"""OpenAI-compatible HTTP adapter around ``.engine.Engine``.

All engine calls run on one dedicated worker thread. That thread is the model lock:
a generation owns it from the first to the last token, and a client disconnect only
sets a flag, so the model is released by the worker itself after closing the
generator. Request and response contents are never logged.

Start with::

    python -I -m uvicorn --app-dir <repo> --factory \\
        integrations.hybrid_cls.server:create_app_from_env --host 127.0.0.1 --workers 1
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import math
import os
import re
import threading
import time
import traceback
import uuid
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Mapping

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.requests import ClientDisconnect

logger = logging.getLogger("hybrid_cls.server")

PROTOCOL_VERSION = 1
POLICY_HEADER = "x-hybrid-cls-policy"
SCOPE_HEADER = "x-hybrid-cls-scope"
METRICS_HEADER = "X-Hybrid-CLS-Metrics"
EXTENSION_PREFIX = "/v1/hybrid-cls/"

MIN_API_KEY_CHARS = 16
DEFAULT_MAX_INPUT_TOKENS = 131_072
DEFAULT_MAX_OUTPUT_TOKENS = 8_192
DEFAULT_MAX_TOKENS = 1_024
DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024
DEFAULT_MAX_QUEUE = 8
MAX_MESSAGES = 8_192
MAX_STOP_SEQUENCES = 16
MAX_STOP_CHARS = 256
MAX_POLICY_CHARS = 2_048
MAX_TEMPERATURE = 2.0

SCOPE_PATTERN = re.compile(r"[0-9a-f]{64}")
DEVICE_PATTERN = re.compile(r"auto|cpu|mps|cuda(:\d{1,3})?")

POLICY_CHOICES: dict[str, tuple[Any, ...]] = {
    "mode": ("auto", "cls_v2", "standard_kv"),
    "salienceMode": ("hybrid", "intrinsic", "plugins"),
    "kvQuantBits": (4, 8),
    "incremental": (True, False),
}
POLICY_RANGES: dict[str, tuple[int, int]] = {
    "minClsTokens": (1, 1_048_576),
    "minReuseQueries": (1, 100),
    "expectedQueries": (1, 100),
    "maxCachedSessions": (1, 64),
    "budgetMiB": (1, 256),
    "tttSteps": (0, 4),
    "tttMicroChunkSize": (0, 4_096),
    "chunkSize": (64, 4_096),
    "maxHippocampusTokens": (1, 16_384),
}

CountTokens = Callable[[list[dict]], int]


class ConfigError(RuntimeError):
    pass


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        kind: str = "invalid_request_error",
        param: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.kind = kind
        self.param = param

    def openai_body(self) -> dict:
        return {
            "error": {
                "message": self.message,
                "type": self.kind,
                "code": self.code,
                "param": self.param,
            }
        }


ENGINE_FAILURE = ApiError(500, "engine_error", "The model failed to process the request.", "server_error")


def _invalid(message: str, param: str | None = None, code: str = "invalid_value") -> ApiError:
    return ApiError(400, code, message, param=param)


def _unsupported(message: str, param: str) -> ApiError:
    return ApiError(400, "unsupported_feature", message, param=param)


# --- settings ---------------------------------------------------------------


def _env_int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    if not re.fullmatch(r"\d{1,10}", raw) or int(raw) < 1:
        raise ConfigError(f"{name} must be a positive integer")
    return int(raw)


@dataclass(frozen=True)
class Settings:
    api_key: str = field(repr=False)
    model_id: str
    model_path: str = ""
    device: str = "auto"
    max_input_tokens: int = DEFAULT_MAX_INPUT_TOKENS
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS
    default_max_tokens: int = DEFAULT_MAX_TOKENS
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES
    max_queue: int = DEFAULT_MAX_QUEUE

    def __post_init__(self) -> None:
        key = self.api_key
        if len(key) < MIN_API_KEY_CHARS or not all("!" <= char <= "~" for char in key):
            raise ConfigError(
                f"HYBRID_CLS_API_KEY needs at least {MIN_API_KEY_CHARS} printable ASCII characters without spaces"
            )
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}", self.model_id):
            raise ConfigError("HYBRID_CLS_MODEL_ID must be a valid router model ID")
        if not DEVICE_PATTERN.fullmatch(self.device):
            raise ConfigError("HYBRID_CLS_DEVICE must be auto, cpu, mps, cuda or cuda:<index>")

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> "Settings":
        required = ("HYBRID_CLS_MODEL_PATH", "HYBRID_CLS_MODEL_ID", "HYBRID_CLS_API_KEY")
        missing = [name for name in required if not env.get(name, "").strip()]
        if missing:
            raise ConfigError(f"Missing environment variables: {', '.join(missing)}")
        return cls(
            api_key=env["HYBRID_CLS_API_KEY"].strip(),
            model_id=env["HYBRID_CLS_MODEL_ID"].strip(),
            model_path=env["HYBRID_CLS_MODEL_PATH"].strip(),
            device=env.get("HYBRID_CLS_DEVICE", "").strip() or "auto",
            max_input_tokens=_env_int(env, "HYBRID_CLS_MAX_INPUT_TOKENS", DEFAULT_MAX_INPUT_TOKENS),
            max_output_tokens=_env_int(env, "HYBRID_CLS_MAX_OUTPUT_TOKENS", DEFAULT_MAX_OUTPUT_TOKENS),
            default_max_tokens=_env_int(env, "HYBRID_CLS_DEFAULT_MAX_TOKENS", DEFAULT_MAX_TOKENS),
            max_body_bytes=_env_int(env, "HYBRID_CLS_MAX_BODY_BYTES", DEFAULT_MAX_BODY_BYTES),
            max_queue=_env_int(env, "HYBRID_CLS_MAX_QUEUE", DEFAULT_MAX_QUEUE),
        )


# --- request validation -----------------------------------------------------


@dataclass(frozen=True)
class ChatRequest:
    messages: list[dict] = field(repr=False)
    policy: dict | None
    scope: str | None
    max_tokens: int
    temperature: float
    top_p: float
    stop: list[str] = field(repr=False)
    stream: bool


def _reject_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate key")
    return result


def _reject_constant(_: str) -> None:
    raise ValueError("non-finite number")


def _load_json(raw: str | bytes) -> Any:
    return json.loads(raw, object_pairs_hook=_reject_duplicate_keys, parse_constant=_reject_constant)


def _single_header(request: Request, name: str) -> str | None:
    values = request.headers.getlist(name)
    if len(values) > 1:
        raise _invalid(f"Header {name} must be sent only once.", name)
    return values[0] if values else None


def parse_policy(raw: str | None) -> dict | None:
    if raw is None:
        return None
    error = _invalid("Invalid Hybrid CLS policy header.", POLICY_HEADER, "invalid_policy")
    if len(raw) > MAX_POLICY_CHARS or not raw.isascii():
        raise error
    try:
        policy = _load_json(raw)
    except (ValueError, RecursionError):
        raise error from None
    if not isinstance(policy, dict) or policy.keys() != POLICY_CHOICES.keys() | POLICY_RANGES.keys():
        raise error
    for name, choices in POLICY_CHOICES.items():
        value = policy[name]
        # type() keeps True/1 and 4/4.0 apart, which equality alone would not.
        if not any(type(value) is type(choice) and value == choice for choice in choices):
            raise error
    for name, (low, high) in POLICY_RANGES.items():
        value = policy[name]
        if type(value) is not int or not low <= value <= high:
            raise error
    if policy["tttMicroChunkSize"] > policy["chunkSize"]:
        raise error
    return policy


def parse_scope(raw: str | None) -> str | None:
    if raw is not None and not SCOPE_PATTERN.fullmatch(raw):
        raise _invalid("Invalid Hybrid CLS scope header.", SCOPE_HEADER, "invalid_scope")
    return raw


def _text(value: Any, param: str) -> str:
    if not isinstance(value, str):
        raise _invalid("Expected a string.", param)
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise _invalid("String is not valid Unicode.", param) from None
    return value


def _content(value: Any, param: str) -> str:
    if isinstance(value, str):
        return _text(value, param)
    if not isinstance(value, list):
        raise _invalid("Content must be a string or a list of text parts.", param)
    parts = []
    for part in value:
        if not isinstance(part, dict) or part.get("type") != "text":
            raise _unsupported("Only text content is supported.", param)
        parts.append(_text(part.get("text"), param))
    return "".join(parts)


def _messages(value: Any) -> list[dict]:
    if not isinstance(value, list) or not 0 < len(value) <= MAX_MESSAGES:
        raise _invalid(f"messages must contain 1 to {MAX_MESSAGES} entries.", "messages")
    messages = []
    for index, message in enumerate(value):
        param = f"messages[{index}]"
        if not isinstance(message, dict):
            raise _invalid("Each message must be an object.", param)
        role = message.get("role")
        if role in ("tool", "function") or message.get("tool_calls") or message.get("function_call"):
            raise _unsupported("Tool calls are not supported.", param)
        if message.get("audio") is not None:
            raise _unsupported("Audio is not supported.", param)
        if role not in ("system", "developer", "user", "assistant"):
            raise _invalid("Unknown message role.", f"{param}.role")
        messages.append(
            {
                "role": "system" if role == "developer" else role,
                "content": _content(message.get("content"), f"{param}.content"),
            }
        )
    return messages


def _reject_unsupported(body: dict) -> None:
    def allowed(name: str, *values: Any) -> None:
        value = body.get(name)
        if value is not None and value not in values:
            raise _unsupported(f"{name} is not supported.", name)

    allowed("tools", [])
    allowed("functions", [])
    allowed("tool_choice", "none")
    allowed("function_call", "none")
    allowed("response_format", {"type": "text"})
    allowed("n", 1)
    allowed("logprobs", False)
    allowed("top_logprobs", 0)
    allowed("logit_bias", {})
    allowed("presence_penalty", 0)
    allowed("frequency_penalty", 0)
    allowed("modalities", ["text"])
    allowed("audio")
    allowed("web_search_options")


def _number(body: dict, name: str, default: float) -> float:
    value = body.get(name)
    if value is None:
        return default
    if type(value) not in (int, float) or not 0 <= value <= MAX_TEMPERATURE or not math.isfinite(value):
        raise _invalid(f"{name} is out of range.", name)
    return float(value)


def _max_tokens(body: dict, settings: Settings) -> int:
    given = {
        name: body[name] for name in ("max_tokens", "max_completion_tokens") if body.get(name) is not None
    }
    for name, value in given.items():
        if type(value) is not int or not 1 <= value <= settings.max_output_tokens:
            raise _invalid(f"{name} must be between 1 and {settings.max_output_tokens}.", name)
    if len(set(given.values())) > 1:
        raise _invalid("max_tokens and max_completion_tokens differ.", "max_tokens")
    if given:
        return next(iter(given.values()))
    return min(settings.default_max_tokens, settings.max_output_tokens)


def _stop(value: Any) -> list[str]:
    if value is None:
        return []
    stop = [value] if isinstance(value, str) else value
    if not isinstance(stop, list) or len(stop) > MAX_STOP_SEQUENCES:
        raise _invalid(f"stop accepts up to {MAX_STOP_SEQUENCES} strings.", "stop")
    for item in stop:
        if not 0 < len(_text(item, "stop")) <= MAX_STOP_CHARS:
            raise _invalid(f"Each stop string needs 1 to {MAX_STOP_CHARS} characters.", "stop")
    return list(stop)


def parse_chat_request(raw: bytes, request: Request, settings: Settings) -> ChatRequest:
    # Policy and scope are trusted router input and come from headers only, never from the body.
    policy = parse_policy(_single_header(request, POLICY_HEADER))
    scope = parse_scope(_single_header(request, SCOPE_HEADER))
    try:
        body = _load_json(raw)
    except (ValueError, RecursionError):
        raise _invalid("Request body is not valid JSON.", code="invalid_json") from None
    if not isinstance(body, dict):
        raise _invalid("Request body must be a JSON object.", code="invalid_json")
    model = body.get("model")
    if not isinstance(model, str):
        raise _invalid("model is required.", "model")
    if model != settings.model_id:
        raise ApiError(404, "model_not_found", "The requested model is not served here.", param="model")
    _reject_unsupported(body)
    stream = body.get("stream")
    if stream is not None and type(stream) is not bool:
        raise _invalid("stream must be a boolean.", "stream")
    top_p = _number(body, "top_p", 1.0)
    if not 0 < top_p <= 1:
        raise _invalid("top_p is out of range.", "top_p")
    return ChatRequest(
        messages=_messages(body.get("messages")),
        policy=policy,
        scope=scope,
        max_tokens=_max_tokens(body, settings),
        temperature=_number(body, "temperature", 1.0),
        top_p=top_p,
        stop=_stop(body.get("stop")),
        stream=bool(stream),
    )


async def _read_body(request: Request, limit: int) -> bytes:
    too_large = ApiError(413, "request_too_large", "Request body is too large.")
    declared = request.headers.get("content-length", "")
    if declared.isdecimal() and int(declared) > limit:
        raise too_large
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise too_large
    return bytes(body)


# --- model worker -----------------------------------------------------------


def _log_failure(stage: str, error: BaseException) -> None:
    # Exception messages may quote prompt text, so only the type and code locations are logged.
    frames = "".join(traceback.format_tb(error.__traceback__))
    logger.error("Engine %s failed: %s\n%s", stage, type(error).__name__, frames)


def _is_count(value: Any) -> bool:
    return type(value) is int and value >= 0


def _encode_telemetry(telemetry: Any) -> str:
    if not isinstance(telemetry, dict):
        raise RuntimeError("engine telemetry must be a dict")
    try:
        return json.dumps(telemetry, separators=(",", ":"), ensure_ascii=True, allow_nan=False)
    except ValueError:
        raise RuntimeError("engine telemetry is not valid JSON") from None


def _check_result(result: Any) -> dict:
    if (
        not isinstance(result, dict)
        or result.get("finish_reason") not in ("stop", "length")
        or not _is_count(result.get("prompt_tokens"))
        or not _is_count(result.get("completion_tokens"))
    ):
        raise RuntimeError("engine returned an invalid final result")
    return result


class Job:
    """One generation, bridging the worker thread and the request's event loop."""

    def __init__(self) -> None:
        self.cancelled = threading.Event()
        self.future: Future | None = None
        self.events: asyncio.Queue = asyncio.Queue()
        self._loop = asyncio.get_running_loop()

    def emit(self, kind: str, value: Any) -> None:
        try:
            self._loop.call_soon_threadsafe(self.events.put_nowait, (kind, value))
        except RuntimeError:
            self.cancelled.set()


class ModelWorker:
    def __init__(self, engine: Any, settings: Settings, count_tokens: CountTokens | None) -> None:
        self._engine = engine
        self._settings = settings
        self._count_tokens = count_tokens
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="hybrid-cls-model")
        self._guard = threading.Lock()
        self._pending = 0
        self._jobs: set[Job] = set()
        self._snapshot: dict = self._executor.submit(self._read_status).result()

    def _read_status(self) -> dict:
        status = self._engine.status()
        counts = {name: status[name] for name in ("sessions", "registerBytes", "kvBytes", "adapterBytes")}
        cls_supported = self._engine.cls_supported
        if (
            not all(_is_count(value) for value in counts.values())
            or not isinstance(status["device"], str)
            or type(cls_supported) is not bool
        ):
            raise RuntimeError("engine returned an invalid status")
        self._snapshot = {
            "protocol": PROTOCOL_VERSION,
            "model": self._settings.model_id,
            "device": status["device"],
            **counts,
            "clsSupported": cls_supported,
        }
        return self._snapshot

    def _clear(self) -> dict:
        self._engine.clear()
        return self._read_status()

    def _release(self, job: Job | None = None) -> None:
        with self._guard:
            self._pending -= 1
            self._jobs.discard(job)

    def _run_exclusive(self, action: Callable[[], dict]) -> asyncio.Future:
        with self._guard:
            self._pending += 1

        def run() -> dict:
            try:
                return action()
            finally:
                self._release()

        return asyncio.shield(asyncio.wrap_future(self._executor.submit(run)))

    async def status(self) -> dict:
        # While the model is busy the engine must not be touched; serve the last snapshot.
        with self._guard:
            busy = self._pending > 0
        return self._snapshot if busy else await self._run_exclusive(self._read_status)

    async def clear(self) -> dict:
        return await self._run_exclusive(self._clear)

    def start(self, chat: ChatRequest) -> Job:
        job = Job()
        with self._guard:
            if self._pending >= self._settings.max_queue:
                raise ApiError(429, "server_busy", "The model is busy. Retry later.", "rate_limit_error")
            self._pending += 1
            self._jobs.add(job)
        job.future = self._executor.submit(self._generate, job, chat)
        return job

    def cancel(self, job: Job) -> None:
        job.cancelled.set()
        # A job that never started gives its queue slot back right away.
        if job.future and job.future.cancel():
            self._release(job)

    def _generate(self, job: Job, chat: ChatRequest) -> None:
        outcome: tuple[str, Any] = ("error", ENGINE_FAILURE)
        iterator = None
        try:
            if job.cancelled.is_set():
                return
            if self._count_tokens and self._count_tokens(chat.messages) > self._settings.max_input_tokens:
                raise _invalid(
                    f"Input exceeds {self._settings.max_input_tokens} tokens.",
                    "messages",
                    "context_length_exceeded",
                )
            iterator = self._engine.generate(
                chat.messages,
                chat.policy,
                chat.scope,
                max_tokens=chat.max_tokens,
                temperature=chat.temperature,
                top_p=chat.top_p,
                stop=chat.stop,
            )
            job.emit("telemetry", _encode_telemetry(next(iterator)))
            while not job.cancelled.is_set():
                item = next(iterator)
                if isinstance(item, str):
                    if item:
                        job.emit("delta", item)
                    continue
                outcome = ("done", _check_result(item))
                break
        except ApiError as error:
            outcome = ("error", error)
        except ValueError:
            logger.warning("Engine rejected an incompatible input")
            outcome = ("error", _invalid("The input is not compatible with the model.", code="incompatible_input"))
        except BaseException as error:  # the waiting request must always get an answer
            _log_failure("generation", error)
        finally:
            self._finish(iterator)
            self._release(job)
            job.emit(*outcome)

    def _finish(self, iterator: Any) -> None:
        try:
            close = getattr(iterator, "close", None)
            if close:
                close()
        except BaseException as error:
            _log_failure("generator close", error)
        try:
            self._read_status()
        except Exception as error:
            _log_failure("status", error)

    def shutdown(self) -> None:
        with self._guard:
            for job in self._jobs:
                job.cancelled.set()
        self._executor.shutdown(wait=True)


# --- HTTP -------------------------------------------------------------------


def _error_response(path: str, error: ApiError, headers: dict | None = None) -> JSONResponse:
    if path.startswith(EXTENSION_PREFIX):
        content = {"success": False, "data": None, "message": error.message}
    else:
        content = error.openai_body()
    return JSONResponse(content, status_code=error.status, headers=headers)


class BearerAuth:
    """Pure ASGI middleware, so unknown paths are protected too and no body is read before auth."""

    def __init__(self, app: Any, api_key: str) -> None:
        self._app = app
        self._digest = hashlib.sha256(api_key.encode("ascii")).digest()

    def _authorized(self, headers: list[tuple[bytes, bytes]]) -> bool:
        values = [value for name, value in headers if name.lower() == b"authorization"]
        if len(values) != 1:
            return False
        scheme, _, token = values[0].partition(b" ")
        matches = hmac.compare_digest(hashlib.sha256(token).digest(), self._digest)
        return matches and scheme.lower() == b"bearer"

    async def __call__(self, scope: dict, receive: Callable, send: Callable) -> None:
        if scope["type"] == "lifespan" or (scope["type"] == "http" and self._authorized(scope["headers"])):
            await self._app(scope, receive, send)
        elif scope["type"] == "http":
            error = ApiError(401, "invalid_api_key", "Invalid or missing API key.", "authentication_error")
            response = _error_response(scope["path"], error, {"WWW-Authenticate": "Bearer"})
            await response(scope, receive, send)
        else:
            await send({"type": "websocket.close", "code": 1008})


class ModelStream(StreamingResponse):
    def __init__(self, content: Any, on_close: Callable[[], None], **kwargs: Any) -> None:
        super().__init__(content, **kwargs)
        self._on_close = on_close

    async def __call__(self, scope: dict, receive: Callable, send: Callable) -> None:
        # Starlette does not reliably close the body iterator on disconnect.
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._on_close()


async def _wait_disconnect(request: Request) -> None:
    while (await request.receive())["type"] != "http.disconnect":
        pass


async def _next_event(job: Job, disconnected: asyncio.Task) -> tuple[str, Any]:
    pending = asyncio.ensure_future(job.events.get())
    try:
        done, _ = await asyncio.wait({pending, disconnected}, return_when=asyncio.FIRST_COMPLETED)
        if pending in done:
            return pending.result()
        raise ClientDisconnect()
    finally:
        pending.cancel()


def _usage(result: dict) -> dict:
    prompt, completion = result["prompt_tokens"], result["completion_tokens"]
    return {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": prompt + completion}


def _sse(data: dict) -> str:
    return f"data: {json.dumps(data, separators=(',', ':'))}\n\n"


async def _stream_events(job: Job, base: dict):
    def chunk(delta: dict, finish_reason: str | None = None) -> str:
        choice = {"index": 0, "delta": delta, "finish_reason": finish_reason}
        return _sse({**base, "choices": [choice]})

    yield chunk({"role": "assistant", "content": ""})
    while True:
        kind, value = await job.events.get()
        if kind == "delta":
            yield chunk({"content": value})
        elif kind == "error":
            # No [DONE] here: a failed stream must not look complete.
            yield _sse(value.openai_body())
            return
        else:
            yield chunk({}, value["finish_reason"])
            yield _sse({**base, "choices": [], "usage": _usage(value)})
            yield "data: [DONE]\n\n"
            return


def create_app(engine: Any, settings: Settings, *, count_tokens: CountTokens | None = None) -> FastAPI:
    worker = ModelWorker(engine, settings, count_tokens)
    created = int(time.time())

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        worker.shutdown()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(BearerAuth, api_key=settings.api_key)

    @app.get("/v1/models")
    async def models():
        model = {"id": settings.model_id, "object": "model", "created": created, "owned_by": "hybrid-cls"}
        return {"object": "list", "data": [model]}

    async def extension(request: Request, action: Callable) -> JSONResponse:
        try:
            data = await action()
        except Exception as error:
            _log_failure("maintenance", error)
            return _error_response(request.url.path, ENGINE_FAILURE)
        return JSONResponse({"success": True, "data": data, "message": ""})

    @app.get(EXTENSION_PREFIX + "status")
    async def status(request: Request):
        return await extension(request, worker.status)

    @app.post(EXTENSION_PREFIX + "clear")
    async def clear(request: Request):
        return await extension(request, worker.clear)

    async def complete(request: Request, chat: ChatRequest) -> Response:
        job = worker.start(chat)
        disconnected = asyncio.ensure_future(_wait_disconnect(request))
        streaming = False
        try:
            kind, value = await _next_event(job, disconnected)
            if kind == "error":
                return _error_response(request.url.path, value)
            headers = {METRICS_HEADER: value}
            base = {
                "id": f"chatcmpl-{uuid.uuid4().hex}",
                "object": "chat.completion.chunk" if chat.stream else "chat.completion",
                "created": int(time.time()),
                "model": settings.model_id,
            }
            if chat.stream:
                streaming = True
                return ModelStream(
                    _stream_events(job, base),
                    on_close=job.cancelled.set,
                    media_type="text/event-stream",
                    headers={**headers, "Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
                )
            text: list[str] = []
            while True:
                kind, value = await _next_event(job, disconnected)
                if kind == "delta":
                    text.append(value)
                elif kind == "error":
                    return _error_response(request.url.path, value, headers)
                else:
                    message = {"role": "assistant", "content": "".join(text)}
                    choice = {"index": 0, "message": message, "finish_reason": value["finish_reason"]}
                    return JSONResponse({**base, "choices": [choice], "usage": _usage(value)}, headers=headers)
        finally:
            # The ASGI receive channel must be free again before a stream starts.
            disconnected.cancel()
            if not streaming:
                worker.cancel(job)
            await asyncio.wait({disconnected})

    @app.post("/v1/chat/completions")
    async def chat_completions(request: Request):
        try:
            raw = await _read_body(request, settings.max_body_bytes)
            return await complete(request, parse_chat_request(raw, request, settings))
        except ApiError as error:
            return _error_response(request.url.path, error)
        except ClientDisconnect:
            return Response(status_code=499)

    return app


# --- production factory -----------------------------------------------------


def _resolve_device(torch: Any, requested: str) -> str:
    if requested == "auto":
        if torch.cuda.is_available():
            return "cuda"
        return "mps" if torch.backends.mps.is_available() else "cpu"
    if requested.startswith("cuda") and not torch.cuda.is_available():
        raise ConfigError("CUDA was requested but is not available")
    if requested == "mps" and not torch.backends.mps.is_available():
        raise ConfigError("MPS was requested but is not available")
    return requested


def load_engine(settings: Settings) -> tuple[Any, CountTokens]:
    path = Path(settings.model_path)
    if not path.is_dir():
        raise ConfigError("HYBRID_CLS_MODEL_PATH must be an existing local directory")
    if not any(path.glob("*.safetensors")):
        raise ConfigError("HYBRID_CLS_MODEL_PATH contains no safetensors weights")

    # Must be set before transformers is imported.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"

    import torch
    from jinja2 import TemplateError
    from transformers import AutoModelForCausalLM, AutoTokenizer

    from .engine import Engine

    local = {"local_files_only": True, "trust_remote_code": False}
    tokenizer = AutoTokenizer.from_pretrained(str(path), **local)
    if not tokenizer.chat_template:
        raise ConfigError("The tokenizer has no chat template")
    device = _resolve_device(torch, settings.device)
    model = AutoModelForCausalLM.from_pretrained(str(path), use_safetensors=True, dtype="auto", **local)
    model.to(device)
    model.eval()

    def count_tokens(messages: list[dict]) -> int:
        try:
            return len(tokenizer.apply_chat_template(messages, tokenize=True, add_generation_prompt=True))
        except TemplateError:
            raise ValueError("chat template rejected the messages") from None

    return Engine(model, tokenizer, model_id=settings.model_id), count_tokens


def create_app_from_env() -> FastAPI:
    settings = Settings.from_env(os.environ)
    engine, count_tokens = load_engine(settings)
    return create_app(engine, settings, count_tokens=count_tokens)
