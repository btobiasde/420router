"""CPU integration tests with a locally built random Llama model, no network needed.

`build_tiny_engine()` is the factory for end-to-end tests.
"""

import sys
from pathlib import Path

import pytest
import torch
from tokenizers import Tokenizer, decoders, models, pre_tokenizers
from transformers import LlamaConfig, LlamaForCausalLM, PreTrainedTokenizerFast

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import engine as engine_module  # noqa: E402
from engine import Engine  # noqa: E402

CHAT_TEMPLATE = (
    "{% for m in messages %}<|im_start|>{{ m['role'] }}\n{{ m['content'] }}<|im_end|>\n{% endfor %}"
    "{% if add_generation_prompt %}<|im_start|>assistant\n{% endif %}"
)


def build_tiny_tokenizer():
    """Byte-level tokenizer: one token per UTF-8 byte plus two chat special tokens."""
    vocab = {c: i for i, c in enumerate(sorted(pre_tokenizers.ByteLevel.alphabet()))}
    raw = Tokenizer(models.BPE(vocab=vocab, merges=[]))
    raw.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False, use_regex=False)
    raw.decoder = decoders.ByteLevel()
    raw.add_special_tokens(["<|im_start|>", "<|im_end|>"])
    return PreTrainedTokenizerFast(
        tokenizer_object=raw, eos_token="<|im_end|>", chat_template=CHAT_TEMPLATE
    )


def build_tiny_model(tokenizer, seed=0, window=16384):
    torch.manual_seed(seed)
    config = LlamaConfig(
        vocab_size=len(tokenizer),
        hidden_size=32,
        intermediate_size=64,
        num_hidden_layers=2,
        num_attention_heads=4,
        num_key_value_heads=2,
        max_position_embeddings=window,
        bos_token_id=None,
        eos_token_id=tokenizer.eos_token_id,
    )
    return LlamaForCausalLM(config).eval()


def build_tiny_engine(seed=0, window=16384):
    tokenizer = build_tiny_tokenizer()
    return Engine(build_tiny_model(tokenizer, seed, window), tokenizer, "tiny-llama")


def make_policy(**overrides):
    policy = {
        "mode": "auto",
        "minClsTokens": 200,
        "minReuseQueries": 2,
        "expectedQueries": 1,
        "maxCachedSessions": 8,
        "budgetMiB": 1,
        "salienceMode": "hybrid",
        "tttSteps": 1,
        "tttMicroChunkSize": 0,
        "chunkSize": 256,
        "maxHippocampusTokens": 1536,
        "kvQuantBits": 4,
        "incremental": True,
    }
    policy.update(overrides)
    return policy


REGIONS = ("north", "south", "east", "west", "central", "coastal", "alpine", "river")
DOCUMENT = "\n\n".join(
    f"Paragraph {i}: the warehouse ledger of the {region} region lists shipment number "
    f"{i * 37 % 101} and its driver."
    for i, region in enumerate(REGIONS)
)
CHAT = [
    {"role": "system", "content": DOCUMENT},
    {"role": "user", "content": "Which region came first?"},
]
FOLLOW_UP = CHAT + [
    {"role": "assistant", "content": "The north region came first."},
    {"role": "user", "content": "And which one came last?"},
]
SCOPE_A = "a" * 64
SCOPE_B = "b" * 64


@pytest.fixture(scope="module")
def shared():
    return build_tiny_engine()


@pytest.fixture
def engine(shared):
    shared.clear()
    return shared


def run(engine, messages, policy, scope=None, **kwargs):
    """Returns (telemetry, text, final, sampled token ids, first step logits)."""
    params = {"max_tokens": 8, "temperature": 0.0, "top_p": 1.0, "stop": []}
    params.update(kwargs)
    tokens, logits = [], []
    original = engine_module._sample

    def spy(step_logits, temperature, top_p):
        logits.append(step_logits.clone())
        tokens.append(original(step_logits, temperature, top_p))
        return tokens[-1]

    engine_module._sample = spy
    try:
        items = list(engine.generate(messages, policy, scope, **params))
    finally:
        engine_module._sample = original
    return items[0], "".join(items[1:-1]), items[-1], tokens, logits[0]


def reference_greedy(engine, messages, count=8):
    ids = engine.tokenizer.apply_chat_template(messages, add_generation_prompt=True)
    output = engine.model.generate(
        torch.tensor([ids]),
        do_sample=False,
        max_new_tokens=count,
        pad_token_id=engine.tokenizer.eos_token_id,
    )
    return output[0, len(ids) :].tolist()


def no_hooks(engine):
    return all(not m._forward_hooks for m in engine.model.modules())


def test_disabled_policy_is_exact_standard_kv(engine):
    telemetry, _, final, tokens, _ = run(engine, CHAT, None, SCOPE_A)
    assert (telemetry["backend"], telemetry["reason"]) == ("standard_kv", "disabled")
    assert tokens == reference_greedy(engine, CHAT)
    assert final["prompt_tokens"] == telemetry["queryTokens"]
    assert final["completion_tokens"] == len(tokens)
    assert telemetry["kvBytes"] > 0
    assert engine.status()["sessions"] == 0


def test_telemetry_contract(engine):
    telemetry = run(engine, CHAT, make_policy(), SCOPE_A)[0]
    assert set(telemetry) == {
        "backend", "reason", "cacheHit", "diff", "spill", "contextTokens", "queryTokens",
        "registerBytes", "kvBytes", "hippocampusTokens", "prefillMs", "queryMs", "sessions",
        "adapterBytes", "tttStepsRun", "retainedSpans", "evictedCandidates",
    }
    assert set(engine.status()) == {"sessions", "registerBytes", "adapterBytes", "kvBytes", "device"}
    assert engine.status()["adapterBytes"] == telemetry["adapterBytes"] > 0
    assert telemetry["tttStepsRun"] > 0
    assert telemetry["retainedSpans"] > 0
    warm = run(engine, CHAT, make_policy(), SCOPE_A)[0]
    assert warm["tttStepsRun"] == warm["retainedSpans"] == warm["evictedCandidates"] == 0


def test_cls_path_runs_ttt_and_matches_library_query(engine):
    telemetry, _, final, tokens, first = run(engine, CHAT, make_policy(), SCOPE_A)
    assert (telemetry["backend"], telemetry["reason"]) == ("cls_v2", "long")
    assert not telemetry["spill"] and not telemetry["cacheHit"]
    assert telemetry["contextTokens"] + telemetry["queryTokens"] == final["prompt_tokens"]
    assert 0 < telemetry["registerBytes"] <= 1024 * 1024
    assert telemetry["hippocampusTokens"] == telemetry["contextTokens"]

    session = engine._router._sessions[SCOPE_A]
    assert session.register.meta["ttt_steps_run"] > 0
    assert session.register.meta["lora_rank"] > 0
    assert any(b.abs().sum() > 0 for _, b in session.neocortex_adapters.values())

    standard_first = run(engine, CHAT, None)[4]
    assert not torch.allclose(first, standard_first)

    # The cached decode must equal the library's own query on a growing query.
    split = telemetry["contextTokens"]
    ids = engine._build_prompt(CHAT).ids
    query = ids[split:]
    for index, token in enumerate(tokens):
        logits = engine._router.engine.query(
            engine.model, session, torch.tensor([query])
        ).logits[0, -1]
        assert int(logits.argmax()) == token, f"step {index}"
        query.append(token)
    assert no_hooks(engine)


def test_warm_session_and_append_only_diff(engine, monkeypatch):
    router_class = engine_module.cls_lib.HybridServingRouter
    original = router_class.apply_diff
    diffs = []

    def spy(self, model, key, ids, **kwargs):
        diffs.append(ids.shape[1])
        return original(self, model, key, ids, **kwargs)

    monkeypatch.setattr(router_class, "apply_diff", spy)
    first = run(engine, CHAT, make_policy(), SCOPE_A)
    warm = run(engine, CHAT, make_policy(), SCOPE_A)
    assert (warm[0]["reason"], warm[0]["cacheHit"], warm[0]["diff"]) == ("warm", True, False)
    assert warm[3] == first[3]

    grown = run(engine, FOLLOW_UP, make_policy(), SCOPE_A)
    assert (grown[0]["backend"], grown[0]["cacheHit"], grown[0]["diff"]) == ("cls_v2", True, True)
    assert diffs == [grown[0]["contextTokens"] - first[0]["contextTokens"]]
    register = engine._router._sessions[SCOPE_A].register
    assert register.meta["diff_updates_applied"] == 1
    assert engine.status()["sessions"] == 1


@pytest.mark.parametrize("incremental", [True, False])
def test_edited_or_non_incremental_context_is_rebuilt(engine, incremental):
    policy = make_policy(incremental=incremental)
    run(engine, CHAT, policy, SCOPE_A)
    if incremental:
        messages = [{"role": "system", "content": DOCUMENT.replace("north", "outer")}, CHAT[1]]
    else:
        messages = FOLLOW_UP
    telemetry = run(engine, messages, policy, SCOPE_A)[0]
    assert (telemetry["cacheHit"], telemetry["diff"], telemetry["reason"]) == (False, False, "long")


def test_scopes_are_isolated_and_none_is_never_cached(engine):
    run(engine, CHAT, make_policy(), SCOPE_A)
    other = run(engine, CHAT, make_policy(), SCOPE_B)[0]
    assert not other["cacheHit"] and other["sessions"] == 2
    engine.clear()
    for _ in range(2):
        telemetry = run(engine, CHAT, make_policy(), None)[0]
        assert telemetry["backend"] == "cls_v2" and not telemetry["cacheHit"]
    assert engine.status()["sessions"] == 0


def test_lru_limit_clear_and_policy_change(engine):
    policy = make_policy(maxCachedSessions=2)
    for scope in (SCOPE_A, SCOPE_B, "c" * 64):
        run(engine, CHAT, policy, scope)
    assert engine.status()["sessions"] == 2
    assert not engine._router.has_cached_session(SCOPE_A)
    assert engine.status()["registerBytes"] > 0 and engine.status()["kvBytes"] > 0

    changed = run(engine, CHAT, make_policy(maxCachedSessions=2, tttSteps=2), SCOPE_B)[0]
    assert not changed["cacheHit"] and changed["sessions"] == 1
    engine.clear()
    assert engine.status()["sessions"] == 0


def test_routing_reasons(engine):
    short = make_policy(minClsTokens=100_000)
    assert run(engine, CHAT, short, SCOPE_A)[0]["reason"] == "short"
    forced = run(engine, CHAT, make_policy(mode="standard_kv"), SCOPE_A)[0]
    assert (forced["backend"], forced["reason"]) == ("standard_kv", "forced")
    cls = run(engine, CHAT, make_policy(mode="cls_v2", minClsTokens=100_000), SCOPE_A)[0]
    assert (cls["backend"], cls["reason"]) == ("cls_v2", "forced")
    engine.clear()
    reuse = make_policy(minClsTokens=100_000, expectedQueries=3)
    assert run(engine, CHAT, reuse, SCOPE_B)[0]["reason"] == "reuse"
    assert run(engine, CHAT, reuse, None)[0]["reason"] == "short"
    tiny = [{"role": "user", "content": "Hi"}]
    assert run(engine, tiny, make_policy(mode="cls_v2"))[0]["reason"] == "no_context"


@pytest.mark.parametrize("mode", ["intrinsic", "plugins", "hybrid"])
def test_salience_modes_and_minimum_memory(engine, mode, monkeypatch):
    if mode == "intrinsic":
        monkeypatch.setattr(engine, "_symbols", lambda *_: pytest.fail("intrinsic must not extract identifiers"))
    telemetry = run(engine, CHAT, make_policy(salienceMode=mode), SCOPE_A)[0]
    assert telemetry["backend"] == "cls_v2"
    assert engine._router.cls_config.salience_mode == mode
    tiny = run(engine, CHAT, make_policy(salienceMode=mode, maxHippocampusTokens=1), SCOPE_B)[0]
    assert tiny["reason"] != "error" and tiny["hippocampusTokens"] <= 1


def test_long_single_user_message_is_split_without_truncation(engine):
    body = "\n\n".join(f"Note {i}: valve {i * 13 % 97} was checked in hall {i % 9}." for i in range(70))
    messages = [{"role": "user", "content": body + "\n\nWhich valve was checked last?"}]
    telemetry, _, final, _, _ = run(engine, messages, make_policy(maxHippocampusTokens=4096))
    assert telemetry["backend"] == "cls_v2"
    assert telemetry["queryTokens"] <= engine_module.MAX_QUERY_TOKENS
    assert telemetry["contextTokens"] + telemetry["queryTokens"] == final["prompt_tokens"]
    prompt = engine._build_prompt(messages)
    query_text = prompt.text[prompt.offsets[telemetry["contextTokens"]][0] :]
    assert query_text.startswith("Note ") and "Which valve was checked last?" in query_text


SECRETS = "\n".join(f'API_KEY_{i} = "sk-{i * 7919:08x}{i * 104729:08x}"' for i in range(30))


@pytest.mark.parametrize("question", ["What are the keys?", "Show the value of `API_KEY_3`."])
def test_spill_falls_back_to_exact_standard_kv(engine, question):
    messages = [{"role": "system", "content": SECRETS}, {"role": "user", "content": question}]
    policy = make_policy(maxHippocampusTokens=64)
    telemetry, _, _, tokens, _ = run(engine, messages, policy, SCOPE_A)
    assert (telemetry["backend"], telemetry["reason"], telemetry["spill"]) == (
        "standard_kv",
        "spill",
        True,
    )
    assert tokens == reference_greedy(engine, messages)


@pytest.mark.parametrize("stage", ["prefill", "query", "diff"])
def test_cls_failure_before_first_output_falls_back(engine, monkeypatch, stage):
    def boom(*args, **kwargs):
        raise RuntimeError("injected")

    messages = CHAT
    if stage == "prefill":
        monkeypatch.setattr(engine_module.cls_lib.HybridServingRouter, "get_or_create_session", boom)
    elif stage == "diff":
        run(engine, CHAT, make_policy(), SCOPE_A)
        monkeypatch.setattr(engine_module.cls_lib.HybridServingRouter, "apply_diff", boom)
        messages = FOLLOW_UP
    else:
        original = engine._forward

        def failing(input_ids, past, adapters):
            if adapters is not None:
                boom()
            return original(input_ids, past, adapters)

        monkeypatch.setattr(engine, "_forward", failing)
    telemetry, _, _, tokens, _ = run(engine, messages, make_policy(), SCOPE_A)
    assert (telemetry["backend"], telemetry["reason"]) == ("standard_kv", "error")
    assert telemetry["sessions"] == 0 and telemetry["registerBytes"] == 0
    assert tokens == reference_greedy(engine, messages)
    assert no_hooks(engine)


def test_missing_library_still_serves_standard_kv(monkeypatch):
    monkeypatch.setattr(engine_module, "cls_lib", None)
    plain = build_tiny_engine()
    telemetry, _, _, tokens, _ = run(plain, CHAT, make_policy(), SCOPE_A)
    assert (telemetry["backend"], telemetry["reason"]) == ("standard_kv", "error")
    assert tokens == reference_greedy(plain, CHAT)


def test_aborted_stream_leaves_no_hooks(engine):
    stream = engine.generate(
        CHAT, make_policy(), SCOPE_A, max_tokens=50, temperature=0.0, top_p=1.0, stop=[]
    )
    assert next(stream)["backend"] == "cls_v2"
    next(stream)
    assert no_hooks(engine) and torch.is_grad_enabled()
    stream.close()
    assert no_hooks(engine)
    assert all(p.requires_grad for p in engine.model.parameters())


def script(engine, monkeypatch, text, eos=True):
    ids = engine.tokenizer(text, add_special_tokens=False)["input_ids"]
    feed = iter(ids + ([engine.tokenizer.eos_token_id] if eos else []))
    monkeypatch.setattr(engine_module, "_sample", lambda *args: next(feed))
    return len(ids)


@pytest.mark.parametrize(
    "stop,max_tokens,expected,finish",
    [
        ([], 100, "Grüße 🎉 ENDE more", "stop"),
        (["ENDE"], 100, "Grüße 🎉 ", "stop"),
        (["üße", "never"], 100, "Gr", "stop"),
        (["more text"], 100, "Grüße 🎉 ENDE more", "stop"),
        (["🎉"], 100, "Grüße ", "stop"),
    ],
)
def test_unicode_stream_and_stop_strings(engine, monkeypatch, stop, max_tokens, expected, finish):
    script(engine, monkeypatch, "Grüße 🎉 ENDE more")
    items = list(
        engine.generate(
            CHAT, None, None, max_tokens=max_tokens, temperature=0.0, top_p=1.0, stop=stop
        )
    )
    deltas = items[1:-1]
    assert "".join(deltas) == expected
    assert all("\ufffd" not in d for d in deltas)
    assert items[-1]["finish_reason"] == finish


def test_length_finish_and_eos_count(engine, monkeypatch):
    length = script(engine, monkeypatch, "abc")
    params = {"temperature": 0.0, "top_p": 1.0, "stop": []}
    items = list(engine.generate(CHAT, None, None, max_tokens=50, **params))
    assert items[-1] == {
        "finish_reason": "stop",
        "prompt_tokens": items[0]["queryTokens"],
        "completion_tokens": length + 1,
    }
    script(engine, monkeypatch, "abc")
    items = list(engine.generate(CHAT, None, None, max_tokens=2, **params))
    assert "".join(items[1:-1]) == "ab" and items[-1]["finish_reason"] == "length"


def test_sampling_is_seeded_and_nucleus_limited(engine):
    outputs = []
    for _ in range(2):
        torch.manual_seed(5)
        outputs.append(run(engine, CHAT, make_policy(), temperature=0.8, top_p=0.9)[3])
    assert outputs[0] == outputs[1]
    logits = torch.tensor([5.0, 1.0, 0.0])
    assert {engine_module._sample(logits, 1.0, 0.5) for _ in range(50)} == {0}


def test_window_limits_and_invalid_input():
    small = build_tiny_engine(window=64)
    params = {"max_tokens": 100, "temperature": 0.0, "top_p": 1.0, "stop": []}
    hi = [{"role": "user", "content": "Hi"}]
    items = list(small.generate(hi, None, None, **params))
    assert items[-1]["prompt_tokens"] + items[-1]["completion_tokens"] <= 65

    bad = [
        (CHAT, None, {}),
        ([], None, {}),
        ([{"role": "user", "content": [{"type": "image_url"}]}], None, {}),
        (hi, {"mode": "auto"}, {}),
        (hi, make_policy(kvQuantBits=5), {}),
        (hi, make_policy(mode="x"), {}),
        (hi, None, {"max_tokens": 0}),
        (hi, None, {"top_p": 0.0}),
        (hi, None, {"temperature": -1.0}),
        (hi, None, {"stop": [""]}),
    ]
    for messages, policy, override in bad:
        with pytest.raises(ValueError):
            next(small.generate(messages, policy, None, **{**params, **override}))


def test_text_parts_match_plain_string(engine):
    parts = [CHAT[0], {"role": "user", "content": [{"type": "text", "text": CHAT[1]["content"]}]}]
    assert engine._build_prompt(parts).ids == engine._build_prompt(CHAT).ids


def test_query_symbols_ignore_plain_words():
    assert engine_module._query_symbols("What is the notice period, e.g. in spring?") is None
    found = engine_module._query_symbols("Fix parse_config, loadUser and `x y` in app.settings")
    assert {"parse_config", "loadUser", "x y", "app.settings", "settings"} <= set(found)
