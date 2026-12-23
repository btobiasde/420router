// A client that stops a stream, or an upstream that breaks, still leaves a bill.
import { describe, it, expect, vi, beforeEach } from "vitest";

const saved = vi.hoisted(() => []);
const upstream = vi.hoisted(() => ({ controller: null }));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(), appendRequestLog: vi.fn(async () => {}), saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async (entry) => { saved.push(entry); }),
}));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: vi.fn() }));
vi.mock("../../open-sse/executors/index.js", async (orig) => ({
  ...(await orig()),
  getExecutor: () => ({
    execute: async ({ body }) => ({
      response: new Response(new ReadableStream({ start(c) { upstream.controller = c; } }), { status: 200, headers: { "content-type": "text/event-stream" } }),
      url: "http://x", headers: {}, transformedBody: body,
    }),
  }),
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");
const { getSession, resetLiveSessions } = await import("../../open-sse/services/liveSessions.js");

const sse = (o) => new TextEncoder().encode(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
const START = sse({ type: "message_start", message: { id: "msg_1", model: "claude-opus-5-6", usage: { input_tokens: 10, cache_read_input_tokens: 400000, cache_creation_input_tokens: 5000, cache_creation: { ephemeral_1h_input_tokens: 5000 }, output_tokens: 1 } } });
const BLOCK = sse({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
const DELTA = sse({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "x".repeat(4000) } });
const END = [sse({ type: "content_block_stop", index: 0 }), sse({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1200 } }), sse({ type: "message_stop" })];
const settle = () => new Promise((r) => setTimeout(r, 20));

async function open(openaiClient) {
  const body = { model: "claude-opus-5-6", max_tokens: 1000, stream: true, messages: [{ role: "user", content: "Hi" }] };
  const abort = new AbortController();
  const result = await handleChatCore({
    body, modelInfo: { provider: "claude", model: "claude-opus-5-6" }, credentials: { accessToken: "sk-ant-oat-test", connectionId: "c1" },
    clientRawRequest: { endpoint: openaiClient ? "/v1/chat/completions" : "/v1/messages", body, headers: openaiClient ? {} : { "user-agent": "claude-cli/2.1.322 (external, cli)", "x-app": "cli" } },
    connectionId: "c1", clientSignal: abort.signal, liveSession: { id: "s1" },
  });
  return { reader: result.response.body.getReader(), abort };
}
async function readUntil(reader, text) {
  let out = "";
  while (!out.includes(text)) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
}

describe.each([["Claude client", false], ["OpenAI client", true]])("interrupted stream, %s", (_name, openaiClient) => {
  beforeEach(() => { saved.length = 0; resetLiveSessions(); vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
  const EXPECTED = { prompt_tokens: 405010, cached_tokens: 400000, cache_creation_input_tokens: 5000, cache_creation_1h_input_tokens: 5000 };

  it("books the request when the client leaves", async () => {
    const { reader } = await open(openaiClient);
    for (const c of [START, BLOCK, DELTA]) upstream.controller.enqueue(c);
    await readUntil(reader, "xxxx");
    await reader.cancel(); await settle();
    expect(saved).toHaveLength(1);
    expect(saved[0].tokens).toMatchObject({ ...EXPECTED, completion_tokens: 1000 });
    expect(getSession("s1")).toMatchObject({ errors: 0, inFlight: 0, cacheReadTokens: 400000 });
  });

  it("books it when the upstream breaks and counts a failure", async () => {
    const { reader } = await open(openaiClient);
    for (const c of [START, BLOCK, DELTA]) upstream.controller.enqueue(c);
    await readUntil(reader, "xxxx");
    upstream.controller.error(new TypeError("terminated"));
    for (;;) { const r = await reader.read().catch(() => ({ done: true })); if (r.done) break; }
    await settle();
    expect(saved).toHaveLength(1);
    expect(saved[0].tokens).toMatchObject(EXPECTED);
    expect(getSession("s1").errors).toBe(1);
  });

  it("books a finished request once, also when the client leaves afterwards", async () => {
    const { reader, abort } = await open(openaiClient);
    for (const c of [START, BLOCK, DELTA, ...END]) upstream.controller.enqueue(c);
    upstream.controller.close();
    for (;;) { if ((await reader.read()).done) break; }
    abort.abort(); await settle();
    expect(saved).toHaveLength(1);
    expect(saved[0].tokens.completion_tokens).toBe(1200);
    expect(getSession("s1").errors).toBe(0);
  });

  it("books nothing when no data has arrived", async () => {
    const { reader } = await open(openaiClient);
    await reader.cancel(); await settle();
    expect(saved).toHaveLength(0);
  });
});
