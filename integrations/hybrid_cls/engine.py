"""Inference engine on top of the optional external `hybrid-cls-v2` package.

The CLS path compresses the context part of a chat prompt into a bounded register
(fast weights plus a small verbatim token store) and attends only the query part
exactly. It is lossy by design. Every other path is a plain KV-cache decode of
the full prompt.

Callers serialise `generate()` behind their own lock.
"""

from __future__ import annotations

import bisect
import hashlib
import inspect
import logging
import re
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from dataclasses import dataclass, replace
from typing import Any, Iterator

import torch

try:
    import hybrid_cls_v2 as cls_lib
except ImportError:
    cls_lib = None

logger = logging.getLogger(__name__)

MIN_CONTEXT_TOKENS = 16
MAX_QUERY_TOKENS = 1024
PREFILL_CHUNK_TOKENS = 2048
MAX_PENDING_DECODE_TOKENS = 8
MAX_QUERY_SYMBOLS = 64

_MODES = ("auto", "cls_v2", "standard_kv")
_SALIENCE_MODES = ("hybrid", "intrinsic", "plugins")
_INT_MINIMA = {
    "minClsTokens": 1,
    "minReuseQueries": 1,
    "expectedQueries": 1,
    "maxCachedSessions": 1,
    "budgetMiB": 1,
    "tttSteps": 0,
    "tttMicroChunkSize": 0,
    "chunkSize": 64,
    "maxHippocampusTokens": 1,
    "kvQuantBits": 4,
}
_ROUTE_REASONS = {
    "forced_standard_kv": "forced",
    "forced_cls_v2": "forced",
    "warm_session_cache_hit": "warm",
    "long_context_threshold": "long",
    "multi_query_session_amortization": "reuse",
    "short_single_shot_zero_ttt_overhead": "short",
}
_UUID_RE = re.compile(r"\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b")
_BACKTICK_RE = re.compile(r"`([^`\n]{2,80})`")
_IDENTIFIER_RE = re.compile(r"\b[A-Za-z_]\w*(?:(?:\.|::)[A-Za-z_]\w*)*", re.ASCII)
_CAMEL_RE = re.compile(r"[a-z][A-Z]")
_DOTTED_RE = re.compile(r"^\w{2,}(?:(?:\.|::)\w{2,})+$", re.ASCII)


@dataclass(frozen=True)
class _Policy:
    mode: str
    min_cls_tokens: int
    min_reuse_queries: int
    expected_queries: int
    max_cached_sessions: int
    incremental: bool
    config_key: tuple
    config: Any


@dataclass(frozen=True)
class _Prompt:
    messages: list
    text: str
    ids: list
    offsets: list | None


@dataclass
class _Cached:
    length: int
    digest: bytes
    register_bytes: int
    kv_bytes: int
    adapter_bytes: int


@dataclass
class _Run:
    logits: torch.Tensor
    cache: Any
    adapters: dict | None


def _parse_policy(raw: dict | None) -> _Policy | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("policy must be a dict or None")
    missing = [k for k in (*_INT_MINIMA, "mode", "salienceMode", "incremental") if k not in raw]
    if missing:
        raise ValueError(f"policy is missing fields: {', '.join(missing)}")
    for name, minimum in _INT_MINIMA.items():
        value = raw[name]
        if not isinstance(value, int) or isinstance(value, bool) or value < minimum:
            raise ValueError(f"policy.{name} must be an integer >= {minimum}")
    if raw["mode"] not in _MODES:
        raise ValueError(f"policy.mode must be one of {_MODES}")
    if raw["salienceMode"] not in _SALIENCE_MODES:
        raise ValueError(f"policy.salienceMode must be one of {_SALIENCE_MODES}")
    if raw["kvQuantBits"] not in (4, 8):
        raise ValueError("policy.kvQuantBits must be 4 or 8")
    if not isinstance(raw["incremental"], bool):
        raise ValueError("policy.incremental must be a boolean")

    fields = {
        "budget_bytes": raw["budgetMiB"] * 1024 * 1024,
        "salience_mode": raw["salienceMode"],
        "ttt_steps": raw["tttSteps"],
        "ttt_micro_chunk_size": raw["tttMicroChunkSize"],
        "chunk_size": raw["chunkSize"],
        "max_hippocampus_tokens": raw["maxHippocampusTokens"],
        "kv_quant_bits": raw["kvQuantBits"],
    }
    return _Policy(
        mode=raw["mode"],
        min_cls_tokens=raw["minClsTokens"],
        min_reuse_queries=raw["minReuseQueries"],
        expected_queries=raw["expectedQueries"],
        max_cached_sessions=raw["maxCachedSessions"],
        incremental=raw["incremental"],
        config_key=tuple(fields.values()),
        config=None if cls_lib is None else cls_lib.CLSV2Config(**fields),
    )


def _normalize_messages(messages: list) -> list:
    if not isinstance(messages, list) or not messages:
        raise ValueError("messages must be a non-empty list")
    normalized = []
    for message in messages:
        if not isinstance(message, dict) or not isinstance(message.get("role"), str):
            raise ValueError("every message needs a string role")
        message = dict(message)
        if message["role"] == "developer":
            message["role"] = "system"
        content = message.get("content")
        if content is None:
            message["content"] = ""
        elif isinstance(content, list):
            if not all(
                isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str)
                for p in content
            ):
                raise ValueError("only text content is supported")
            message["content"] = "".join(p["text"] for p in content)
        elif not isinstance(content, str):
            raise ValueError("message content must be a string or a list of text parts")
        normalized.append(message)
    return normalized


def _digest(ids: list) -> bytes:
    return hashlib.sha256(",".join(map(str, ids)).encode("ascii")).digest()


def _tail_boundary(text: str, offsets: list | None, n: int) -> int:
    """Split a prompt without a usable turn boundary, preferring a paragraph start."""
    limit = min(MAX_QUERY_TOKENS, n // 2)
    if limit < 1:
        return 0
    low = n - limit
    if offsets is None:
        return low
    high = max(low, n - max(1, limit // 4))
    checks = (
        lambda c: text.endswith("\n\n", 0, c),
        lambda c: text.endswith("\n", 0, c),
        lambda c: 0 < c < len(text) and (text[c].isspace() or text[c - 1].isspace()),
    )
    for check in checks:
        for token in range(low, high + 1):
            start = offsets[token][0]
            if start >= offsets[token - 1][1] and check(start):
                return token
    return low


def _query_symbols(text: str) -> list | None:
    """Identifier-like names only: passing plain words would disable the untargeted spill check."""
    found = dict.fromkeys(_UUID_RE.findall(text))
    found.update(dict.fromkeys(_BACKTICK_RE.findall(text)))
    for name in _IDENTIFIER_RE.findall(text):
        dotted = bool(_DOTTED_RE.match(name))
        if dotted or "_" in name.strip("_") or _CAMEL_RE.search(name):
            found[name] = None
            if dotted:
                found[re.split(r"\.|::", name)[-1]] = None
    return list(found)[:MAX_QUERY_SYMBOLS] or None


def _cache_bytes(cache: Any) -> int:
    total = 0
    for layer in getattr(cache, "layers", None) or []:
        for tensor in (getattr(layer, "keys", None), getattr(layer, "values", None)):
            if tensor is not None:
                total += tensor.numel() * tensor.element_size()
    return total


def _sample(logits: torch.Tensor, temperature: float, top_p: float) -> int:
    if temperature <= 0:
        return int(logits.argmax())
    probs = torch.softmax(logits / temperature, dim=-1)
    if top_p >= 1:
        return int(torch.multinomial(probs, 1))
    values, indices = probs.sort(descending=True)
    values = torch.where(values.cumsum(0) - values < top_p, values, torch.zeros_like(values))
    return int(indices[torch.multinomial(values, 1)])


class _StreamDecoder:
    """Incremental detokenizer that does not emit half of a multi-byte character."""

    def __init__(self, tokenizer: Any) -> None:
        self._tokenizer = tokenizer
        self._ids: list = []
        self._read = 0

    def _decode(self, ids: list) -> str:
        if not ids:
            return ""
        return self._tokenizer.decode(
            ids, skip_special_tokens=True, clean_up_tokenization_spaces=False
        )

    def _delta(self) -> str:
        # The already emitted prefix window keeps leading-space handling intact.
        before = self._decode(self._ids[: self._read])
        return self._decode(self._ids)[len(before) :]

    def push(self, token: int) -> str:
        self._ids.append(token)
        delta = self._delta()
        stalled = len(self._ids) - self._read > MAX_PENDING_DECODE_TOKENS
        if not delta or (delta.endswith("\ufffd") and not stalled):
            return ""
        self._ids = self._ids[self._read :]
        self._read = len(self._ids)
        return delta

    def flush(self) -> str:
        delta = self._delta()
        self._read = len(self._ids)
        return delta


class _StopBuffer:
    """Holds back text that could be the beginning of a stop string."""

    def __init__(self, stop: list) -> None:
        self._stop = stop
        self._held = ""

    def push(self, text: str) -> tuple:
        self._held += text
        hits = [at for s in self._stop if (at := self._held.find(s)) >= 0]
        if hits:
            out, self._held = self._held[: min(hits)], ""
            return out, True
        keep = max(
            (k for s in self._stop for k in range(1, len(s)) if self._held.endswith(s[:k])),
            default=0,
        )
        cut = len(self._held) - keep
        out, self._held = self._held[:cut], self._held[cut:]
        return out, False

    def flush(self) -> str:
        out, self._held = self._held, ""
        return out


class Engine:
    def __init__(self, model: Any, tokenizer: Any, model_id: str) -> None:
        if not getattr(tokenizer, "chat_template", None):
            raise ValueError("tokenizer has no chat template")
        self.model = model
        self.tokenizer = tokenizer
        self.model_id = model_id
        self.device = model.get_input_embeddings().weight.device

        parameters = inspect.signature(model.forward).parameters
        self._last_logits_arg = next(
            (n for n in ("logits_to_keep", "num_logits_to_keep") if n in parameters), None
        )
        text_config = getattr(model.config, "text_config", None) or model.config
        self._window = getattr(text_config, "max_position_embeddings", None)

        self._eos_ids: set = set()
        for source in (getattr(model, "generation_config", None), tokenizer):
            eos = getattr(source, "eos_token_id", None)
            if isinstance(eos, int):
                self._eos_ids.add(eos)
            elif eos is not None:
                self._eos_ids.update(eos)

        self._cls_supported = cls_lib is not None and bool(
            cls_lib.discover_lora_targets(model, cls_lib.DEFAULT_LORA_TARGETS)
        )
        self._router: Any = None
        self._router_key: tuple | None = None
        self._cached: OrderedDict = OrderedDict()
        self._lock = threading.RLock()

    # ----- public API ---------------------------------------------------------

    def generate(
        self,
        messages: list,
        policy: dict | None,
        scope: str | None,
        *,
        max_tokens: int,
        temperature: float,
        top_p: float,
        stop: list,
    ) -> Iterator:
        if not isinstance(max_tokens, int) or max_tokens < 1:
            raise ValueError("max_tokens must be a positive integer")
        if temperature is None or not 0 <= temperature < float("inf"):
            raise ValueError("temperature must be >= 0")
        if top_p is None or not 0 < top_p <= 1:
            raise ValueError("top_p must be in (0, 1]")
        stop = list(stop or [])
        if not all(isinstance(s, str) and s for s in stop):
            raise ValueError("stop must contain non-empty strings")
        if scope is not None and (not isinstance(scope, str) or not scope):
            raise ValueError("scope must be a non-empty string or None")
        parsed = _parse_policy(policy)
        prompt = self._build_prompt(messages)
        length = len(prompt.ids)
        if self._window and length > self._window:
            raise ValueError(f"prompt has {length} tokens, the model window is {self._window}")

        run, telemetry = self._prepare(prompt, parsed, scope)
        yield telemetry

        limit = max_tokens if not self._window else min(max_tokens, self._window - length + 1)
        decoder = _StreamDecoder(self.tokenizer)
        stopper = _StopBuffer(stop)
        completion = 0
        finish = "length"
        stopped = False
        token = None
        for _ in range(limit):
            if token is not None:
                run.logits, run.cache = self._forward(self._tensor([token]), run.cache, run.adapters)
            if torch.isnan(run.logits).any():
                raise RuntimeError("model produced invalid logits")
            token = _sample(run.logits, temperature, top_p)
            completion += 1
            if token in self._eos_ids:
                finish = "stop"
                break
            text, stopped = stopper.push(decoder.push(token))
            if text:
                yield text
            if stopped:
                finish = "stop"
                break
        if not stopped:
            text, stopped = stopper.push(decoder.flush())
            if stopped:
                finish = "stop"
            text += stopper.flush()
            if text:
                yield text
        yield {"finish_reason": finish, "prompt_tokens": length, "completion_tokens": completion}

    @property
    def cls_supported(self) -> bool:
        return self._cls_supported

    def status(self) -> dict:
        with self._lock:
            cached = list(self._cached.values())
        return {
            "sessions": len(cached),
            "registerBytes": sum(c.register_bytes for c in cached),
            "kvBytes": sum(c.kv_bytes for c in cached),
            "adapterBytes": sum(c.adapter_bytes for c in cached),
            "device": str(self.device),
        }

    def clear(self) -> None:
        with self._lock:
            if self._router is not None:
                self._router.clear_sessions()
            self._cached.clear()

    # ----- prompt -------------------------------------------------------------

    def _render(self, messages: list, add_generation_prompt: bool) -> str:
        return self.tokenizer.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=add_generation_prompt
        )

    def _build_prompt(self, messages: list) -> _Prompt:
        messages = _normalize_messages(messages)
        try:
            text = self._render(messages, True)
        except Exception as exc:
            raise ValueError("messages are not compatible with the chat template") from exc
        fast = bool(getattr(self.tokenizer, "is_fast", False))
        encoded = self.tokenizer(text, add_special_tokens=False, return_offsets_mapping=fast)
        ids = list(encoded["input_ids"])
        if not ids:
            raise ValueError("chat template produced an empty prompt")
        offsets = [tuple(p) for p in encoded["offset_mapping"]] if fast else None
        return _Prompt(messages, text, ids, offsets)

    def _turn_boundary(self, prompt: _Prompt, index: int) -> int | None:
        if index < 1:
            return None
        try:
            prefix = self._render(prompt.messages[:index], False)
        except Exception:
            return None
        if not prefix or not prompt.text.startswith(prefix):
            return None
        if prompt.offsets is None:
            ids = list(self.tokenizer(prefix, add_special_tokens=False)["input_ids"])
            token = len(ids) if prompt.ids[: len(ids)] == ids else 0
        else:
            token = bisect.bisect_right([end for _, end in prompt.offsets], len(prefix))
        return token if 0 < token < len(prompt.ids) else None

    @staticmethod
    def _last_user(messages: list) -> int:
        users = [i for i, m in enumerate(messages) if m["role"] == "user"]
        return users[-1] if users else len(messages) - 1

    def _split(self, prompt: _Prompt) -> int:
        """Token index where the verbatim query starts; everything before it is context."""
        last = self._last_user(prompt.messages)
        starts = [last]
        if last > 0 and prompt.messages[last - 1]["role"] == "assistant":
            starts.insert(0, last - 1)
        for index in starts:
            token = self._turn_boundary(prompt, index)
            if token is not None and len(prompt.ids) - token <= MAX_QUERY_TOKENS:
                return token
        return _tail_boundary(prompt.text, prompt.offsets, len(prompt.ids))

    def _symbols(self, prompt: _Prompt, split: int) -> list | None:
        content = prompt.messages[self._last_user(prompt.messages)]["content"].strip()
        at = prompt.text.rfind(content) if content else -1
        if at >= 0 and prompt.offsets is not None:
            content = prompt.text[max(at, prompt.offsets[split][0]) : at + len(content)]
        return _query_symbols(content)

    # ----- model --------------------------------------------------------------

    def _tensor(self, ids: list) -> torch.Tensor:
        return torch.tensor([ids], dtype=torch.long, device=self.device)

    @contextmanager
    def _adapted(self, adapters: dict | None):
        """Fast weights are only hooked in for the duration of a single forward."""
        if adapters is None:
            yield
            return
        with cls_lib.NeocortexFastWeights.apply_adapters(self.model, adapters, scale=1.0):
            if self.device.type == "cuda":
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    yield
            else:
                yield

    def _forward(self, input_ids: torch.Tensor, past: Any, adapters: dict | None) -> tuple:
        kwargs = {"input_ids": input_ids, "past_key_values": past, "use_cache": True}
        if self._last_logits_arg:
            kwargs[self._last_logits_arg] = 1
        with torch.no_grad(), self._adapted(adapters):
            out = self.model(**kwargs)
        if out.past_key_values is None:
            raise RuntimeError("model returned no KV cache")
        return out.logits[0, -1].float(), out.past_key_values

    # ----- routing ------------------------------------------------------------

    def _prepare(self, prompt: _Prompt, policy: _Policy | None, scope: str | None) -> tuple:
        n = len(prompt.ids)
        telemetry = {
            "backend": "standard_kv",
            "reason": "disabled",
            "cacheHit": False,
            "diff": False,
            "spill": False,
            "contextTokens": 0,
            "queryTokens": n,
            "registerBytes": 0,
            "kvBytes": 0,
            "adapterBytes": 0,
            "tttStepsRun": 0,
            "retainedSpans": 0,
            "evictedCandidates": 0,
            "hippocampusTokens": 0,
            "prefillMs": 0.0,
            "queryMs": 0.0,
            "sessions": 0,
        }
        run = None
        started = time.perf_counter()
        if policy is not None and policy.mode == "standard_kv":
            telemetry["reason"] = "forced"
        elif policy is not None:
            split = self._split(prompt)
            if split < MIN_CONTEXT_TOKENS:
                telemetry["reason"] = "no_context"
            else:
                telemetry.update(contextTokens=split, queryTokens=n - split)
                failed = None
                try:
                    run = self._run_cls(prompt, split, policy, scope, telemetry)
                except Exception as exc:
                    failed = type(exc).__name__
                # Handled outside the except block so the traceback no longer pins tensors.
                if failed:
                    logger.warning("CLS path failed (%s), using standard KV", failed)
                    self._evict(scope)
                    telemetry.update(
                        reason="error",
                        cacheHit=False,
                        diff=False,
                        spill=False,
                        registerBytes=0,
                        adapterBytes=0,
                        hippocampusTokens=0,
                    )
                    if self.device.type == "cuda":
                        torch.cuda.empty_cache()

        if run is None:
            logits, cache = None, None
            for at in range(0, n, PREFILL_CHUNK_TOKENS):
                chunk = self._tensor(prompt.ids[at : at + PREFILL_CHUNK_TOKENS])
                logits, cache = self._forward(chunk, cache, None)
            if self.device.type == "cuda":
                torch.cuda.synchronize(self.device)
            telemetry.update(
                backend="standard_kv",
                prefillMs=(time.perf_counter() - started) * 1000,
                kvBytes=_cache_bytes(cache),
            )
            run = _Run(logits, cache, None)
        telemetry["sessions"] = self.status()["sessions"]
        return run, telemetry

    def _router_for(self, policy: _Policy) -> Any:
        routing = cls_lib.ServingRouterConfig(
            min_cls_tokens=policy.min_cls_tokens,
            min_reuse_queries=policy.min_reuse_queries,
            max_cached_sessions=policy.max_cached_sessions,
            force_mode=policy.mode,
        )
        with self._lock:
            if self._router is None or self._router_key != policy.config_key:
                self.clear()
                self._router = cls_lib.HybridServingRouter(replace(policy.config), routing)
                self._router_key = policy.config_key
            else:
                self._router.router_config = routing
            self._trim(policy.max_cached_sessions)
            return self._router

    def _trim(self, limit: int) -> None:
        with self._lock:
            while len(self._cached) > limit:
                oldest, _ = self._cached.popitem(last=False)
                self._router.evict_session(oldest)

    def _evict(self, scope: str | None) -> None:
        if scope is None:
            return
        with self._lock:
            self._cached.pop(scope, None)
            if self._router is not None:
                self._router.evict_session(scope)

    def _run_cls(
        self, prompt: _Prompt, split: int, policy: _Policy, scope: str | None, telemetry: dict
    ) -> _Run | None:
        """Return a ready CLS run, or None when the request belongs on standard KV."""
        if not self._cls_supported:
            raise RuntimeError("CLS is not available for this model")
        router = self._router_for(policy)

        cached = None
        if scope is not None and router.has_cached_session(scope):
            cached = self._cached.get(scope)
            append_only = (
                cached is not None
                and split >= cached.length
                and _digest(prompt.ids[: cached.length]) == cached.digest
                and (split == cached.length or policy.incremental)
            )
            if not append_only:
                self._evict(scope)
                cached = None

        route = router.decide_route(
            context_tokens=split,
            expected_queries=policy.expected_queries if scope is not None else 1,
            session_key=scope,
        )
        telemetry["reason"] = _ROUTE_REASONS[route.reason]
        if route.backend != "cls_v2":
            return None

        started = time.perf_counter()
        start = cached.length if cached is not None and split > cached.length else 0
        source_text, offsets = None, None
        if prompt.offsets is not None:
            char_start = prompt.offsets[start][0]
            source_text = prompt.text[char_start : prompt.offsets[split][0]]
            offsets = [(a - char_start, b - char_start) for a, b in prompt.offsets[start:split]]
        context = self._tensor(prompt.ids[start:split])

        if start:
            session = router.apply_diff(
                self.model, scope, context, diff_text=source_text, offset_mapping=offsets
            )
            telemetry["diff"] = True
        elif scope is not None:
            session = router.get_or_create_session(
                self.model, scope, context, source_text=source_text, offset_mapping=offsets
            )
        else:
            register = router.engine.prefill(
                self.model, context, source_text=source_text, offset_mapping=offsets
            )
            session = router.engine.materialize_session(self.model, register, device=self.device)

        register_bytes = session.register.exact_bytes()
        kv_bytes = session.hippocampus_kv.exact_bytes()
        adapter_bytes = cls_lib.measure_physical_tensor_bytes(session.neocortex_adapters)
        if scope is not None:
            with self._lock:
                self._cached[scope] = _Cached(
                    split, _digest(prompt.ids[:split]), register_bytes, kv_bytes, adapter_bytes
                )
                self._cached.move_to_end(scope)
                self._trim(policy.max_cached_sessions)
        if self.device.type == "cuda":
            torch.cuda.synchronize(self.device)
        # A warm lookup must not count training and extraction a second time.
        meta = session.register.meta if not route.cache_hit or start else {}
        telemetry.update(
            cacheHit=route.cache_hit,
            adapterBytes=adapter_bytes,
            tttStepsRun=int(meta.get("ttt_steps_run", 0)),
            retainedSpans=int(meta.get("retained_spans", 0)),
            evictedCandidates=int(meta.get("evicted_candidates", 0)),
            registerBytes=register_bytes,
            kvBytes=kv_bytes,
            hippocampusTokens=session.hippocampus_token_count,
            prefillMs=(time.perf_counter() - started) * 1000,
        )

        symbols = None if policy.config.salience_mode == "intrinsic" else self._symbols(prompt, split)
        spill = session.register.spill_summary(query_symbols=symbols)
        if spill.should_escalate_to_ol or session.hippocampus_token_count == 0:
            telemetry.update(reason="spill", spill=True)
            return None

        started = time.perf_counter()
        past = session.hippocampus_kv.materialize_for_query(device=self.device)
        if past is None:
            raise RuntimeError("CLS did not materialize the context cache")
        adapters = session.neocortex_adapters
        logits, cache = self._forward(self._tensor(prompt.ids[split:]), past, adapters)
        if torch.isnan(logits).any():
            raise RuntimeError("CLS path produced invalid logits")
        telemetry.update(backend="cls_v2", queryMs=(time.perf_counter() - started) * 1000)
        return _Run(logits, cache, adapters)
