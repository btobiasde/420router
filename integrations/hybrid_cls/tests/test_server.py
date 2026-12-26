import asyncio
import json
import logging
import secrets
import sys
import threading
import time
import types
from pathlib import Path

import pytest
from anyio.from_thread import start_blocking_portal
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from integrations.hybrid_cls import server  # noqa: E402

API_KEY = secrets.token_hex(24)
AUTH = {"Authorization": f"Bearer {API_KEY}"}
MODEL = "test-model"
CHAT = "/v1/chat/completions"
STATUS = "/v1/hybrid-cls/status"
CLEAR = "/v1/hybrid-cls/clear"
TELEMETRY = {"mode": "cls_v2", "note": "ü", "reused": False}
TIMEOUT = 5
POLICY = {
    "mode": "auto",
    "minClsTokens": 8192,
    "minReuseQueries": 2,
    "expectedQueries": 1,
    "maxCachedSessions": 8,
    "budgetMiB": 32,
    "salienceMode": "hybrid",
    "tttSteps": 1,
    "tttMicroChunkSize": 0,
    "chunkSize": 256,
    "maxHippocampusTokens": 1536,
    "kvQuantBits": 4,
    "incremental": True,
}


class FakeEngine:
    cls_supported = True

    def __init__(self):
        self.calls = []
        self.deltas = ["Hel", "lo"]
        self.finish_reason = "stop"
        self.fail_before = None
        self.fail_after = None
        self.gate = None
        self.started = threading.Event()
        self.closed = threading.Event()
        self.active = 0
        self.max_active = 0
        self.sessions = 0
        self.cleared = 0
        self.threads = set()

    def generate(self, messages, policy, scope, **options):
        self.calls.append((messages, policy, scope, options))
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        self.threads.add(threading.get_ident())
        self.closed.clear()
        try:
            if self.fail_before:
                raise self.fail_before
            yield TELEMETRY
            self.started.set()
            if self.gate:
                assert self.gate.wait(TIMEOUT)
            yield from self.deltas
            if self.fail_after:
                raise self.fail_after
            self.sessions += 1
            yield {"finish_reason": self.finish_reason, "prompt_tokens": 7, "completion_tokens": 2}
        finally:
            self.threads.add(threading.get_ident())
            self.active -= 1
            self.closed.set()

    def status(self):
        return {"sessions": self.sessions, "registerBytes": 10, "kvBytes": 20, "adapterBytes": 30, "device": "cpu"}

    def clear(self):
        self.cleared += 1
        self.sessions = 0


@pytest.fixture(scope="module", autouse=True)
def shared_portal():
    # Reuse one event loop instead of creating a socket pair for each HTTP request on Windows.
    with start_blocking_portal() as portal:
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(TestClient, "portal", portal)
            yield


def make_client(engine=None, count_tokens=None, **overrides):
    engine = engine or FakeEngine()
    settings = server.Settings(api_key=API_KEY, model_id=MODEL, **overrides)
    client = TestClient(server.create_app(engine, settings, count_tokens=count_tokens))
    client.headers.update(AUTH)
    return client, engine


def body(**extra):
    return {"model": MODEL, "messages": [{"role": "user", "content": "hi"}], **extra}


def events(text):
    return [line.removeprefix("data: ") for line in text.split("\n\n") if line]


def wait_until(condition):
    deadline = time.monotonic() + TIMEOUT
    while not condition():
        assert time.monotonic() < deadline
        time.sleep(0.01)


def in_thread(function):
    result = {}
    thread = threading.Thread(target=lambda: result.update(value=function()), daemon=True)
    thread.start()
    return thread, result


@pytest.mark.parametrize(
    "method,path",
    [("GET", "/v1/models"), ("POST", CHAT), ("GET", STATUS), ("POST", CLEAR), ("GET", "/nope"), ("GET", "/docs")],
)
@pytest.mark.parametrize("authorization", [None, "Bearer wrong", f"Basic {API_KEY}", API_KEY, "Bearer "])
def test_every_endpoint_requires_the_key(method, path, authorization):
    client, engine = make_client()
    del client.headers["Authorization"]
    headers = {"Authorization": authorization} if authorization else {}

    response = client.request(method, path, headers=headers, json=body())

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert API_KEY not in response.text
    assert engine.calls == [] and engine.cleared == 0


@pytest.mark.parametrize("cls_supported", [True, False])
def test_models_and_extension_endpoints(cls_supported):
    engine = FakeEngine()
    engine.cls_supported = cls_supported
    client, _ = make_client(engine)
    engine.sessions = 3

    models = client.get("/v1/models").json()
    assert models["object"] == "list"
    assert [model["id"] for model in models["data"]] == [MODEL]

    data = {
        "protocol": 1,
        "model": MODEL,
        "device": "cpu",
        "sessions": 3,
        "registerBytes": 10,
        "kvBytes": 20,
        "adapterBytes": 30,
        "clsSupported": cls_supported,
    }
    assert client.get(STATUS).json() == {"success": True, "data": data, "message": ""}
    assert client.post(CLEAR).json() == {"success": True, "data": {**data, "sessions": 0}, "message": ""}
    assert engine.cleared == 1


def test_maintenance_failure_is_generic():
    client, engine = make_client()

    def fail():
        raise RuntimeError("secret detail")

    engine.clear = fail
    response = client.post(CLEAR)

    assert response.status_code == 500
    assert response.json()["success"] is False
    assert "secret detail" not in response.text


def test_json_completion():
    client, engine = make_client()

    response = client.post(CHAT, json=body())

    assert response.status_code == 200
    result = response.json()
    assert result["object"] == "chat.completion"
    assert result["choices"][0]["message"] == {"role": "assistant", "content": "Hello"}
    assert result["choices"][0]["finish_reason"] == "stop"
    assert result["usage"] == {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9}
    metrics = response.headers["x-hybrid-cls-metrics"]
    assert metrics.isascii() and " " not in metrics
    assert json.loads(metrics) == TELEMETRY
    messages, policy, scope, options = engine.calls[0]
    assert messages == [{"role": "user", "content": "hi"}]
    assert policy is None and scope is None
    assert options == {"max_tokens": 1024, "temperature": 1.0, "top_p": 1.0, "stop": []}


@pytest.mark.parametrize("finish_reason", ["stop", "length"])
def test_streaming_completion(finish_reason):
    client, engine = make_client()
    engine.finish_reason = finish_reason

    response = client.post(CHAT, json=body(stream=True, stream_options={"include_usage": True}))

    assert response.headers["content-type"].startswith("text/event-stream")
    assert json.loads(response.headers["x-hybrid-cls-metrics"]) == TELEMETRY
    lines = events(response.text)
    assert lines[-1] == "[DONE]"
    chunks = [json.loads(line) for line in lines[:-1]]
    assert chunks[0]["choices"][0]["delta"]["role"] == "assistant"
    assert "".join(c["choices"][0]["delta"].get("content", "") for c in chunks if c["choices"]) == "Hello"
    assert chunks[-2]["choices"][0]["finish_reason"] == finish_reason
    assert chunks[-1]["choices"] == []
    assert chunks[-1]["usage"] == {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9}
    assert len({c["id"] for c in chunks}) == 1


def test_parameters_headers_and_content_are_forwarded():
    client, engine = make_client()
    scope = "a1" * 32
    payload = body(
        messages=[
            {"role": "developer", "content": "rules"},
            {"role": "user", "content": [{"type": "text", "text": "a"}, {"type": "text", "text": "b"}]},
        ],
        max_completion_tokens=12,
        temperature=0,
        top_p=0.5,
        stop="END",
        tools=[],
        response_format={"type": "text"},
        policy={"mode": "cls_v2"},
        scope="f" * 64,
    )
    headers = {"X-Hybrid-CLS-Policy": json.dumps(POLICY, separators=(",", ":")), "X-Hybrid-CLS-Scope": scope}

    assert client.post(CHAT, json=payload, headers=headers).status_code == 200

    messages, policy, got_scope, options = engine.calls[0]
    assert messages == [{"role": "system", "content": "rules"}, {"role": "user", "content": "ab"}]
    assert policy == POLICY and got_scope == scope
    assert options == {"max_tokens": 12, "temperature": 0.0, "top_p": 0.5, "stop": ["END"]}


def test_policy_and_scope_are_never_taken_from_the_body():
    client, engine = make_client()

    client.post(CHAT, json=body(policy=POLICY, scope="a" * 64))

    assert engine.calls[0][1:3] == (None, None)


def policy_text(**changes):
    return json.dumps({**POLICY, **changes})


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "null",
        "[]",
        "{",
        json.dumps({k: v for k, v in POLICY.items() if k != "mode"}),
        policy_text(extra=1),
        policy_text(mode="fast"),
        policy_text(salienceMode=None),
        policy_text(minClsTokens=0),
        policy_text(minClsTokens=1_048_577),
        policy_text(budgetMiB=True),
        policy_text(budgetMiB=32.0),
        policy_text(budgetMiB="32"),
        policy_text(kvQuantBits=6),
        policy_text(kvQuantBits=4.0),
        policy_text(incremental=1),
        policy_text(chunkSize=63),
        policy_text(tttMicroChunkSize=257),
        policy_text().replace('"mode": "auto"', '"mode": "auto", "mode": "cls_v2"'),
        policy_text() + " " * 2048,
        "[" * 2000,
    ],
)
def test_invalid_policy_is_rejected(raw):
    client, engine = make_client()

    response = client.post(CHAT, json=body(), headers={"X-Hybrid-CLS-Policy": raw})

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_policy"
    assert engine.calls == []


@pytest.mark.parametrize("scope", ["", "a" * 63, "a" * 65, "A" * 64, "g" * 64])
def test_invalid_scope_is_rejected(scope):
    client, engine = make_client()

    response = client.post(CHAT, json=body(), headers={"X-Hybrid-CLS-Scope": scope})

    assert response.status_code == 400
    assert engine.calls == []


@pytest.mark.parametrize(
    "extra",
    [
        {"tools": [{"type": "function", "function": {"name": "x"}}]},
        {"tool_choice": "auto"},
        {"functions": [{"name": "x"}]},
        {"response_format": {"type": "json_object"}},
        {"response_format": {"type": "json_schema"}},
        {"n": 2},
        {"logprobs": True},
        {"modalities": ["text", "audio"]},
        {"frequency_penalty": 1},
        {"messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "x"}}]}]},
        {"messages": [{"role": "tool", "content": "x"}]},
        {"messages": [{"role": "assistant", "content": None, "tool_calls": [{"id": "1"}]}]},
        {"messages": []},
        {"messages": "hi"},
        {"messages": [{"role": "root", "content": "x"}]},
        {"messages": [{"role": "user", "content": 1}]},
        {"messages": [{"role": "user", "content": "\ud800"}]},
        {"max_tokens": 0},
        {"max_tokens": True},
        {"max_tokens": 8193},
        {"max_tokens": 1, "max_completion_tokens": 2},
        {"temperature": -1},
        {"temperature": 3},
        {"temperature": "1"},
        {"top_p": 0},
        {"top_p": 2},
        {"stop": [""]},
        {"stop": ["x"] * 17},
        {"stop": 1},
        {"stream": "yes"},
    ],
)
def test_invalid_requests_are_rejected(extra):
    client, engine = make_client()

    response = client.post(CHAT, content=json.dumps(body(**extra)))

    assert response.status_code == 400
    assert response.json()["error"]["type"] == "invalid_request_error"
    assert engine.calls == []


@pytest.mark.parametrize("raw", ["", "[]", "{", '{"temperature": NaN}', "[" * 100_000])
def test_invalid_json_is_rejected(raw):
    client, _ = make_client()

    assert client.post(CHAT, content=raw).status_code == 400


def test_unknown_model_and_oversized_body():
    client, engine = make_client(max_body_bytes=200)

    assert client.post(CHAT, json=body(model="other")).status_code == 404
    assert client.post(CHAT, content=b"x" * 201).status_code == 413
    assert client.post(CHAT, content=iter([b"x" * 150, b"x" * 150])).status_code == 413
    assert engine.calls == []


def test_input_token_limit():
    client, engine = make_client(count_tokens=lambda messages: 11, max_input_tokens=10)

    response = client.post(CHAT, json=body(stream=True))

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "context_length_exceeded"
    assert engine.calls == []


@pytest.mark.parametrize("error,status", [(ValueError("secret prompt"), 400), (RuntimeError("secret prompt"), 500)])
def test_engine_errors_before_first_output(error, status, caplog):
    client, engine = make_client()
    engine.fail_before = error

    with caplog.at_level(logging.DEBUG):
        response = client.post(CHAT, json=body(stream=True))

    assert response.status_code == status
    assert "secret prompt" not in response.text + caplog.text
    assert API_KEY not in caplog.text
    engine.fail_before = None
    assert client.post(CHAT, json=body()).status_code == 200


@pytest.mark.parametrize("stream", [True, False])
def test_engine_error_during_generation(stream, caplog):
    client, engine = make_client()
    engine.fail_after = RuntimeError("secret prompt")

    with caplog.at_level(logging.DEBUG):
        response = client.post(CHAT, json=body(stream=stream))

    assert "secret prompt" not in response.text + caplog.text
    assert "[DONE]" not in response.text
    if stream:
        assert json.loads(events(response.text)[-1])["error"]["code"] == "engine_error"
    else:
        assert response.status_code == 500
    assert engine.closed.is_set()


def test_generations_are_serialized_on_one_thread():
    client, engine = make_client()
    engine.gate = threading.Event()
    threads = [in_thread(lambda: client.post(CHAT, json=body()).status_code) for _ in range(3)]
    assert engine.started.wait(TIMEOUT)
    time.sleep(0.1)
    assert len(engine.calls) == 1

    engine.gate.set()
    for thread, result in threads:
        thread.join(TIMEOUT)
        assert result["value"] == 200
    assert engine.max_active == 1
    assert len(engine.threads) == 1


def test_busy_model_serves_cached_status_limits_queue_and_delays_clear():
    client, engine = make_client(max_queue=1)
    engine.gate = threading.Event()
    running, first = in_thread(lambda: client.post(CHAT, json=body()).status_code)
    assert engine.started.wait(TIMEOUT)
    engine.sessions = 99

    assert client.get(STATUS).json()["data"]["sessions"] == 0
    assert client.post(CHAT, json=body()).status_code == 429
    clearing, cleared = in_thread(lambda: client.post(CLEAR).json())
    time.sleep(0.1)
    assert engine.cleared == 0

    engine.gate.set()
    running.join(TIMEOUT)
    clearing.join(TIMEOUT)
    assert first["value"] == 200
    assert cleared["value"]["data"]["sessions"] == 0
    assert engine.cleared == 1


@pytest.mark.parametrize("spec_version,stream", [("2.3", True), ("2.4", True), ("2.3", False)])
def test_disconnect_closes_the_generator_and_releases_the_model(spec_version, stream):
    engine = FakeEngine()
    engine.gate = threading.Event()
    engine.deltas = ["x"] * 5
    settings = server.Settings(api_key=API_KEY, model_id=MODEL)
    app = server.create_app(engine, settings)
    raw = json.dumps(body(stream=stream)).encode()
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": spec_version},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": CHAT,
        "raw_path": CHAT.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"authorization", AUTH["Authorization"].encode())],
        "client": ("127.0.0.1", 1),
        "server": ("127.0.0.1", 80),
    }

    async def run():
        disconnect = asyncio.Event()
        requests = [{"type": "http.request", "body": raw, "more_body": False}]

        async def receive():
            if requests:
                return requests.pop()
            await disconnect.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            if message["type"] == "http.response.body" and disconnect.is_set():
                raise OSError("client gone")
            if message["type"] == "http.response.body":
                # Drop the client only once the engine is inside its next step.
                assert await asyncio.to_thread(engine.started.wait, TIMEOUT)
                disconnect.set()
                if spec_version == "2.4":
                    raise OSError("client gone")

        request = asyncio.ensure_future(app(scope, receive, send))
        assert await asyncio.to_thread(engine.started.wait, TIMEOUT)
        if not stream:
            disconnect.set()
        await asyncio.wait({request}, timeout=TIMEOUT)
        assert request.done()
        if not request.cancelled():
            request.exception()
        # The engine is still inside its step, so it keeps the model until that returns.
        assert engine.active == 1
        engine.gate.set()

    asyncio.run(run())

    wait_until(engine.closed.is_set)
    assert engine.sessions == 0, "generation ran to completion despite the disconnect"
    client = TestClient(app)
    client.headers.update(AUTH)
    engine.gate = None
    assert client.post(CHAT, json=body()).status_code == 200
    assert engine.max_active == 1


def test_disconnect_while_queued_frees_the_slot_without_running():
    engine = FakeEngine()
    engine.gate = threading.Event()
    settings = server.Settings(api_key=API_KEY, model_id=MODEL, max_queue=2)
    app = server.create_app(engine, settings)
    client = TestClient(app)
    client.headers.update(AUTH)
    running, first = in_thread(lambda: client.post(CHAT, json=body()).status_code)
    assert engine.started.wait(TIMEOUT)
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": CHAT,
        "raw_path": CHAT.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"authorization", AUTH["Authorization"].encode())],
        "client": ("127.0.0.1", 1),
        "server": ("127.0.0.1", 80),
    }

    async def abandoned():
        messages = [
            {"type": "http.disconnect"},
            {"type": "http.request", "body": json.dumps(body()).encode(), "more_body": False},
        ]

        async def receive():
            return messages.pop()

        async def send(message):
            pass

        await asyncio.wait_for(app(scope, receive, send), TIMEOUT)

    asyncio.run(abandoned())
    second, queued = in_thread(lambda: client.post(CHAT, json=body()).status_code)
    time.sleep(0.2)
    engine.gate.set()
    running.join(TIMEOUT)
    second.join(TIMEOUT)

    assert (first["value"], queued["value"]) == (200, 200)
    assert len(engine.calls) == 2


def test_settings_from_env():
    env = {"HYBRID_CLS_MODEL_PATH": "/models/x", "HYBRID_CLS_MODEL_ID": MODEL, "HYBRID_CLS_API_KEY": API_KEY}

    settings = server.Settings.from_env({**env, "HYBRID_CLS_MAX_OUTPUT_TOKENS": "64"})

    assert settings.max_output_tokens == 64 and settings.device == "auto"
    assert API_KEY not in repr(settings)
    for name in env:
        with pytest.raises(server.ConfigError, match=name):
            server.Settings.from_env({k: v for k, v in env.items() if k != name})
    for change in (
        {"HYBRID_CLS_API_KEY": "short"},
        {"HYBRID_CLS_API_KEY": "with space 0123456789"},
        {"HYBRID_CLS_DEVICE": "tpu"},
        {"HYBRID_CLS_MAX_QUEUE": "0"},
    ):
        with pytest.raises(server.ConfigError):
            server.Settings.from_env({**env, **change})


def test_loader_requires_local_safetensors(tmp_path):
    for path in (tmp_path / "missing", tmp_path):
        with pytest.raises(server.ConfigError):
            server.load_engine(server.Settings(api_key=API_KEY, model_id=MODEL, model_path=str(path)))


def test_loader_uses_only_local_trusted_files(tmp_path, monkeypatch):
    import transformers

    (tmp_path / "model.safetensors").write_bytes(b"")
    calls = {}

    class Tokenizer:
        chat_template = "template"

        def apply_chat_template(self, messages, **kwargs):
            return [1, 2, 3]

    class Model:
        def to(self, device):
            calls["device"] = device

        def eval(self):
            pass

    def load(name, result):
        def from_pretrained(path, **kwargs):
            calls[name] = kwargs
            return result

        return types.SimpleNamespace(from_pretrained=from_pretrained)

    monkeypatch.setenv("HF_HUB_OFFLINE", "0")
    monkeypatch.setenv("TRANSFORMERS_OFFLINE", "0")
    monkeypatch.setattr(transformers, "AutoTokenizer", load("tokenizer", Tokenizer()), raising=False)
    monkeypatch.setattr(transformers, "AutoModelForCausalLM", load("model", Model()), raising=False)
    fake_module = types.ModuleType("integrations.hybrid_cls.engine")
    fake_module.Engine = lambda model, tokenizer, model_id: (model, tokenizer, model_id)
    monkeypatch.setitem(sys.modules, fake_module.__name__, fake_module)
    settings = server.Settings(api_key=API_KEY, model_id=MODEL, model_path=str(tmp_path), device="cpu")

    engine, count_tokens = server.load_engine(settings)

    assert engine[2] == MODEL
    assert count_tokens([]) == 3
    for name in ("tokenizer", "model"):
        assert calls[name]["local_files_only"] is True
        assert calls[name]["trust_remote_code"] is False
    assert calls["model"]["use_safetensors"] is True
    assert calls["device"] == "cpu"
