// chatCore must put every failed upstream attempt on record exactly once, and
// must not count requests the client cancelled.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const recorded = vi.hoisted(() => []);
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: (e) => { recorded.push(e); } }));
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

const call = (over = {}) => handleChatCore({
  body: { model: "deepseek/deepseek-chat", messages: [{ role: "user", content: "hi" }], stream: false },
  modelInfo: { provider: "deepseek", model: "deepseek-chat" },
  credentials: { apiKey: "k" },
  connectionId: "c1",
  apiKey: "sk-client",
  clientRawRequest: { endpoint: "/v1/chat/completions", headers: {} },
  log: { info() {}, warn() {}, debug() {}, error() {}, line() {}, errorLine() {} },
  ...over,
});

const upstream = (body, init) => ({ response: new Response(body, init), url: "https://up.stream", headers: {}, transformedBody: {} });

beforeEach(() => { recorded.length = 0; execute.mockReset(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("chatCore failure recording", () => {
  it("records an upstream error status once", async () => {
    execute.mockResolvedValue(upstream(JSON.stringify({ error: { message: "slow down" } }), { status: 429 }));
    const result = await call();
    expect(result).toMatchObject({ success: false, status: 429 });
    expect(recorded).toEqual([expect.objectContaining({ provider: "deepseek", model: "deepseek-chat", connectionId: "c1", status: 429, message: "slow down" })]);
  });

  it("records a connection failure as 502", async () => {
    execute.mockRejectedValue(new Error("fetch failed"));
    await call();
    expect(recorded).toEqual([expect.objectContaining({ status: 502, message: "fetch failed" })]);
  });

  it("does not record a success", async () => {
    execute.mockResolvedValue(upstream(JSON.stringify({ id: "x", choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } }));
    const result = await call();
    expect(result.success).toBe(true);
    expect(recorded).toEqual([]);
  });

  it("does not blame the provider when the client went away", async () => {
    const abort = new AbortController();
    execute.mockImplementation(async () => { abort.abort(); throw Object.assign(new Error("aborted"), { name: "AbortError" }); });
    await call({ clientSignal: abort.signal });
    expect(recorded).toEqual([]);
  });

  it("records a stream that breaks after it started", async () => {
    let pulls = 0;
    const broken = new ReadableStream({
      pull(c) {
        if (pulls++ === 0) c.enqueue(new TextEncoder().encode('data: {"id":"x","choices":[{"index":0,"delta":{"content":"he"}}]}\n\n'));
        else c.error(new Error("socket broke"));
      },
    });
    execute.mockResolvedValue(upstream(broken, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const result = await call({ body: { model: "deepseek/deepseek-chat", messages: [{ role: "user", content: "hi" }], stream: true } });
    await result.response.text().catch(() => {});
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ status: 502 });
    expect(recorded[0].message).toContain("socket broke");
  });
});
