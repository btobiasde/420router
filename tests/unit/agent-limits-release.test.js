// The slot callbacks of the real chatCore: whatever ends the upstream call must
// report it, or a provider limit would stay used up.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: vi.fn() }));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
}));
const execute = vi.hoisted(() => vi.fn());
vi.mock("../../open-sse/executors/index.js", async (original) => ({
  ...(await original()),
  getExecutor: () => ({ execute, parseError: null, refreshCredentials: async () => null, noAuth: false }),
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");

let started;
let released;
const call = (stream, over = {}) => handleChatCore({
  body: { model: "deepseek/deepseek-chat", messages: [{ role: "user", content: "hi" }], stream },
  modelInfo: { provider: "deepseek", model: "deepseek-chat" },
  credentials: { apiKey: "k" },
  connectionId: "c1",
  clientRawRequest: { endpoint: "/v1/chat/completions", headers: {} },
  log: { info() {}, warn() {}, debug() {}, error() {}, line() {}, errorLine() {} },
  onSlotStarted: started,
  onSlotReleased: released,
  ...over,
});
const upstream = (body, init) => ({ response: new Response(body, init), url: "https://up.stream", headers: {}, transformedBody: {} });
const chunk = new TextEncoder().encode('data: {"id":"x","choices":[{"index":0,"delta":{"content":"he"}}]}\n\n');
const sse = (pull) => upstream(new ReadableStream({ pull }), { status: 200, headers: { "content-type": "text/event-stream" } });
const json = upstream.bind(null, JSON.stringify({ id: "x", choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => { execute.mockReset(); started = vi.fn(); released = vi.fn(); });

describe("chatCore agent slot callbacks", () => {
  it("non-stream success", async () => {
    execute.mockResolvedValue(json());
    expect((await call(false)).success).toBe(true);
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("upstream error status and connection failure", async () => {
    execute.mockResolvedValueOnce(upstream("nope", { status: 500 })).mockRejectedValueOnce(new Error("fetch failed"));
    await call(false);
    expect(released).toHaveBeenCalledTimes(1);
    await call(true);
    expect(released).toHaveBeenCalledTimes(2);
  });

  it("stream: held until the last chunk", async () => {
    let pulls = 0;
    execute.mockResolvedValue(sse((c) => { if (pulls++ === 0) c.enqueue(chunk); else c.close(); }));
    const result = await call(true);
    expect(started).toHaveBeenCalledTimes(1);
    expect(released).not.toHaveBeenCalled();
    await result.response.text();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("stream: client cancels the body", async () => {
    execute.mockResolvedValue(sse((c) => c.enqueue(chunk)));
    const result = await call(true);
    await result.response.body.cancel();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("stream: client disconnects without reading", async () => {
    execute.mockResolvedValue(sse((c) => c.enqueue(chunk)));
    const abort = new AbortController();
    await call(true, { clientSignal: abort.signal });
    abort.abort();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("stream: upstream breaks", async () => {
    execute.mockResolvedValue(sse((c) => c.error(new Error("socket broke"))));
    const result = await call(true);
    await result.response.text().catch(() => {});
    expect(released).toHaveBeenCalledTimes(1);
  });
});
