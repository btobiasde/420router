import { afterEach, describe, expect, it, vi } from "vitest";
import { canRecoverMessages, recoverMessages } from "../../open-sse/services/messageRecovery.js";
import { MESSAGE_RECOVERY } from "../../open-sse/config/runtimeConfig.js";
import { handleComboChat } from "../../open-sse/services/combo.js";
import { createStreamController } from "../../open-sse/utils/streamHandler.js";
import { handleStreamingResponse } from "../../open-sse/handlers/chatCore/streamingHandler.js";
import { initTranslators } from "../../open-sse/translator/index.js";

vi.mock("@/lib/usageDb.js", () => ({ saveRequestDetail: vi.fn(async () => {}), saveRequestUsage: vi.fn(async () => {}), appendRequestLog: vi.fn(async () => {}), trackPendingRequest: vi.fn() }));
initTranslators();
const config = { ...MESSAGE_RECOVERY, backoffMs: [1, 1, 1] };
const headers = { "content-type": "text/event-stream" };
const log = { info: vi.fn(), warn: vi.fn(), errorLine: vi.fn() };
const encode = s => new TextEncoder().encode(s);
const frame = (type, fields = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
const start = frame("message_start", { message: { id: "msg_1234", content: [] } });
const block = (index, content_block) => frame("content_block_start", { index, content_block });
const delta = (index, delta) => frame("content_block_delta", { index, delta });
const close = index => frame("content_block_stop", { index });
const end = stop_reason => frame("message_delta", { delta: { stop_reason } }) + frame("message_stop");
const text = s => block(0, { type: "text", text: "" }) + delta(0, { type: "text_delta", text: s }) + close(0);
const tool = (index, id, partial_json = "{}") => block(index, { type: "tool_use", id, name: "Run", input: {} }) + delta(index, { type: "input_json_delta", partial_json }) + close(index);
const ok = start + text("fertig äöü") + end("end_turn");
const lost = frame("error", { error: { code: "gateway_timeout", message: "upstream connection lost" } });
const sse = s => new Response(s, { headers });
const data = async res => (await res.text()).replaceAll('event: ping\ndata: {"type":"ping"}\n\n', "");
const play = (dispatch, more = {}) => recoverMessages({ dispatch, log, config, ...more });
const deferred = () => {
  let control;
  const cancel = vi.fn();
  const response = sse(new ReadableStream({ start(c) { control = c; }, cancel }));
  return { control, cancel, response };
};

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Messages recovery eligibility", () => {
  const path = "/api/v1/messages";
  const body = { stream: true, tools: [{ name: "Run", input_schema: {} }] };
  it("guards the agent's Messages turns, never JSON, other endpoints or hosted tools", () => {
    expect(canRecoverMessages(path, body)).toBe(true);
    expect(canRecoverMessages(path, { stream: true }, "claude")).toBe(true);
    expect(canRecoverMessages(path, { stream: true })).toBe(false);
    expect(canRecoverMessages(path, { ...body, stream: false }, "claude")).toBe(false);
    expect(canRecoverMessages("/v1/responses", body, "claude")).toBe(false);
    expect(canRecoverMessages(path, { ...body, mcp_servers: [{}] }, "claude")).toBe(false);
    expect(canRecoverMessages(path, { ...body, tools: [{ type: "code_execution_20250825", name: "code_execution" }] }, "claude")).toBe(false);
  });
});

describe("one Messages turn per request", () => {
  it.each([
    ["partial answer", start + text("discard me") + lost],
    ["a completed client tool and a cut second tool", start + tool(0, "discard") + block(1, { type: "tool_use", id: "b", name: "Run" }) + lost],
    ["invalid tool arguments", start + tool(0, "discard", '{"p":') + end("tool_use")],
    ["two identical tool ids", start + tool(0, "discard") + tool(1, "discard") + end("tool_use")],
    ["missing message_stop", start + text("discard")],
    ["empty end_turn", start + end("end_turn")],
    ["no body bytes", ""],
    ["lost stream after thinking", start + block(0, { type: "thinking" }) + delta(0, { type: "thinking_delta", thinking: "discard" }) + close(0) + lost],
  ])("discards %s atomically", async (_, failed) => {
    const complete = start + tool(0, "new1") + tool(1, "new2") + end("tool_use");
    const dispatch = vi.fn().mockResolvedValueOnce(sse(failed)).mockResolvedValueOnce(sse(complete));
    expect(await data(await play(dispatch))).toBe(complete);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
  it("handles split UTF-8, split CRLF and a message_stop whose blank line arrives separately", async () => {
    const message = ok.replaceAll("\n", "\r\n");
    const wire = encode(message);
    const dispatch = vi.fn(() => sse(new ReadableStream({ start(c) { for (const byte of wire) c.enqueue(Uint8Array.of(byte)); c.close(); } })));
    expect(await data(await play(dispatch))).toBe(message);
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("rejects without leaking any earlier tools or internal errors", async () => {
    const dispatch = vi.fn(() => sse(start + tool(0, "discard") + frame("error", { error: { type: "invalid_request_error", message: "private detail" } })));
    const out = await data(await play(dispatch));
    expect(out).toContain("event: error");
    expect(out).not.toMatch(/discard|private detail|message_start/);
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it.each([start + end("refusal"), start + end("max_tokens"), start + end("stop_sequence")])("never replays an explicit terminal %s", async message => {
    const dispatch = vi.fn(() => sse(message));
    expect(await data(await play(dispatch))).toBe(message);
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("keeps HTTP errors, retry-after and JSON intact before the first stream", async () => {
    for (const status of [200, 400, 401, 403, 429, 502]) {
      const response = Response.json({}, { status, headers: { "retry-after": "60" } });
      const dispatch = vi.fn(() => response);
      expect(await play(dispatch)).toBe(response);
      expect(dispatch).toHaveBeenCalledOnce();
    }
  });
  it("retries a transient HTTP error during recovery but stops on an access denial", async () => {
    const dispatch = vi.fn().mockResolvedValueOnce(sse(lost)).mockResolvedValueOnce(new Response(null, { status: 502 })).mockResolvedValueOnce(new Response(null, { status: 403 }));
    const out = await data(await play(dispatch));
    expect(out.match(/event: error/g)).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledTimes(3);
  });
  it("bounds replay, sends just one error and never fabricates success", async () => {
    const dispatch = vi.fn(() => sse(start + text("discard") + lost));
    const out = await data(await play(dispatch));
    expect(dispatch).toHaveBeenCalledTimes(4);
    expect(out.match(/event: error/g)).toHaveLength(1);
    expect(out).not.toMatch(/discard|message_stop|message_start/);
  });
  it("never replays after committing at the memory cap", async () => {
    const dispatch = vi.fn(() => sse(start + text("partial") + lost));
    const out = await data(await play(dispatch, { config: { ...config, maxBytes: 16 } }));
    expect(out).toBe(start + text("partial") + lost);
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("keeps the client alive throughout a retry, with no pending bytes from attempt one", async () => {
    vi.useFakeTimers();
    const upstream = deferred();
    const dispatch = vi.fn().mockResolvedValueOnce(upstream.response).mockResolvedValueOnce(sse(ok));
    const result = await play(dispatch, { config: { ...config, heartbeatMs: 100, backoffMs: [200] } });
    const out = result.text();
    upstream.control.enqueue(encode(start + tool(0, "discard")));
    await vi.advanceTimersByTimeAsync(250);
    upstream.control.error(new TypeError("terminated"));
    await vi.advanceTimersByTimeAsync(210);
    const wire = await out;
    expect(wire.match(/event: ping/g)).toHaveLength(5);
    expect(wire).not.toContain("discard");
    expect(wire.endsWith(ok)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels the first upstream even if the client leaves before reading the initial ping", async () => {
    const first = deferred();
    const dispatch = vi.fn(() => first.response);
    const response = await play(dispatch);
    await response.body.cancel();
    expect(first.cancel).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("cancels the active reader, never retries a client abort", async () => {
    const first = deferred();
    const dispatch = vi.fn(() => first.response);
    const signal = new AbortController();
    const out = (await play(dispatch, { signal: signal.signal })).text();
    await new Promise(resolve => setImmediate(resolve));
    signal.abort();
    expect(await out).not.toContain("error");
    expect(first.cancel).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("stops a backoff when the downstream reader leaves", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn(() => sse(lost));
    const reader = (await play(dispatch)).body.getReader();
    await reader.read();
    await vi.advanceTimersByTimeAsync(0);
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(10000);
    expect(dispatch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("uses the next configured combo member after content and a disconnect", async () => {
    const tried = [];
    const dispatch = recovery => handleComboChat({
      body: { messages: [] }, comboName: "test", models: ["p/a", "p/b"], log, recovery,
      handleSingleModel: async (_, name) => { tried.push(name); return sse(name === "p/a" ? start + text("bad") + lost : ok); },
    });
    expect(await data(await play(dispatch))).toBe(ok);
    expect(tried).toEqual(["p/a", "p/b"]);
  });
});

async function translate(source, targetFormat, onStreamComplete = vi.fn()) {
  const provider = targetFormat === "openai-responses" ? "codex" : targetFormat === "claude" ? "claude" : "openai-compatible-chat-test";
  const streamController = createStreamController({ provider, log, onError: vi.fn() });
  const result = await handleStreamingResponse({ providerResponse: sse(source), provider, model: "test", sourceFormat: "claude", targetFormat, body: { messages: [] }, stream: true, requestStartTime: Date.now(), streamController, onStreamComplete, log, recovery: true });
  return result.response;
}

describe("actual translation pipeline", () => {
  it("retries a silent chat node despite role-only and keepalive frames, not while tool arguments advance", async () => {
    vi.useFakeTimers();
    const upstream = deferred();
    const dispatch = vi.fn().mockImplementationOnce(() => translate(upstream.response.body, "openai")).mockResolvedValueOnce(sse(ok));
    const out = data(await play(dispatch));
    const chunk = delta => encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
    upstream.control.enqueue(chunk({ tool_calls: [{ index: 0, id: "old", function: { name: "Check", arguments: "{" } }] }));
    const ms = config.compatibleIdleMs;
    await vi.advanceTimersByTimeAsync(ms - 100);
    upstream.control.enqueue(chunk({ tool_calls: [{ index: 0, function: { arguments: "}" } }] }));
    await vi.advanceTimersByTimeAsync(ms - 100);
    expect(dispatch).toHaveBeenCalledOnce();
    upstream.control.enqueue(encode(": keepalive\n\n"));
    upstream.control.enqueue(chunk({ role: "assistant" }));
    await vi.advanceTimersByTimeAsync(200);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(await out).toBe(ok);
    expect(upstream.cancel).toHaveBeenCalledOnce();
  });
  it("does not shorten silent Codex reasoning", async () => {
    vi.useFakeTimers();
    const upstream = deferred();
    const dispatch = vi.fn(() => translate(upstream.response.body, "openai-responses"));
    const out = data(await play(dispatch));
    await vi.advanceTimersByTimeAsync(config.compatibleIdleMs + 1000);
    upstream.control.enqueue(encode(frame("response.output_text.delta", { delta: "finished" }) + frame("response.completed", { response: { status: "completed" } })));
    await vi.advanceTimersByTimeAsync(10);
    expect(await out).toContain("finished");
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("passes a second empty answer in a row on, thinking included", async () => {
    const empty = start + block(0, { type: "thinking" }) + delta(0, { type: "thinking_delta", thinking: "nothing to say" }) + close(0) + end("end_turn");
    const dispatch = vi.fn(async () => sse(empty));
    expect(await data(await play(dispatch))).toBe(empty);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("keeps retrying when an empty answer is followed by a fault", async () => {
    const answers = [start + end("end_turn"), start + text("discard"), start + end("end_turn"), ok];
    const dispatch = vi.fn(async () => sse(answers.shift()));
    expect(await data(await play(dispatch))).toBe(ok);
    expect(dispatch).toHaveBeenCalledTimes(4);
  });

  it("does not turn a definitive provider rejection into a retryable empty completion", async () => {
    const raw = 'data: {"error":{"code":"context_length_exceeded","message":"internal details"}}\n\n';
    const dispatch = vi.fn(() => translate(raw, "openai"));
    const wire = await data(await play(dispatch));
    expect(wire).toContain("event: error");
    expect(wire).not.toContain("internal details");
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("detects a Responses EOF before the translator fabricates a tool finish", async () => {
    const raw = frame("response.output_item.added", { item: { type: "function_call", id: "a", call_id: "call_a", name: "Run" } });
    const dispatch = vi.fn().mockImplementationOnce(() => translate(raw, "openai-responses")).mockResolvedValueOnce(sse(ok));
    expect(await data(await play(dispatch))).toBe(ok);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
  it("delivers an intact native Messages turn before TCP EOF and finalizes usage once", async () => {
    const upstream = deferred();
    const onComplete = vi.fn();
    const out = play(() => translate(upstream.response.body, "claude", onComplete));
    upstream.control.enqueue(encode(ok));
    expect(await data(await out)).toBe(ok);
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete.mock.calls[0][3]).toEqual({ interrupted: false });
  });
});
