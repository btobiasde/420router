// A refused fast request must reach the client as a normal answer at standard
// speed and must never count as an error of the account.
import { beforeEach, describe, expect, it, vi } from "vitest";

const recorded = vi.hoisted(() => []);
const booked = vi.hoisted(() => []);
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: (e) => { recorded.push(e); } }));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async (entry) => { booked.push(entry); }),
}));
const execute = vi.hoisted(() => vi.fn());
vi.mock("../../open-sse/executors/index.js", async (original) => ({
  ...(await original()),
  getExecutor: () => ({ execute, parseError: null, refreshCredentials: async () => null, noAuth: false }),
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");
const { resetFastModePauses } = await import("../../open-sse/services/fastMode.js");

const sent = [];
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const streamed = (text) => new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
const claudeAnswer = (speed) => streamed(sse([
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], usage: { input_tokens: 10, output_tokens: 1, ...(speed ? { speed } : {}) } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
  { type: "message_stop" },
]));
const codexAnswer = () => streamed(sse([
  { type: "response.created", response: { id: "r", created_at: 1 } },
  { type: "response.output_item.done", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] } },
  { type: "response.completed", response: { id: "r", status: "completed", usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } } },
]));
const refused = (status, message) => new Response(JSON.stringify({ type: "error", error: { message } }), { status, headers: { "content-type": "application/json" } });

const answers = (...list) => execute.mockImplementation(async ({ body }) => {
  sent.push({ speed: body.speed, service_tier: body.service_tier });
  return { response: list.shift(), url: "https://up.stream", headers: {}, transformedBody: {} };
});
const call = (provider, model, over = {}, body = {}) => handleChatCore({
  body: { model: `${provider}/${model}`, max_tokens: 50, messages: [{ role: "user", content: "hi" }], stream: true, ...body },
  modelInfo: { provider, model },
  credentials: { accessToken: "t" },
  connectionId: "c1",
  apiKey: "sk-client",
  sourceFormatOverride: "claude",
  clientRawRequest: { endpoint: "/v1/messages", headers: {} },
  log: { info() {}, warn() {}, debug() {}, error() {}, line() {}, errorLine() {} },
  ...over,
});
const finish = async (result) => { const text = await result.response.text(); await new Promise((r) => setTimeout(r, 0)); return text; };

beforeEach(() => { recorded.length = 0; booked.length = 0; sent.length = 0; execute.mockReset(); resetFastModePauses(); });

describe("fast mode in chatCore", () => {
  it("runs a forced Claude request fast and books it as fast", async () => {
    answers(claudeAnswer("fast"));
    await finish(await call("claude", "claude-opus-5-5", { fastMode: true }));
    expect(sent).toEqual([{ speed: "fast", service_tier: undefined }]);
    expect(booked[0].tokens).toMatchObject({ completion_tokens: 4, speed: "fast" });
  });

  it("books standard when Anthropic says it ran at standard speed", async () => {
    answers(claudeAnswer("standard"));
    await finish(await call("claude", "claude-opus-5-5", { fastMode: true }));
    expect(booked[0].tokens).not.toHaveProperty("speed");
  });

  it("turns /fast of an Anthropic client into the Codex tier", async () => {
    answers(codexAnswer());
    await finish(await call("codex", "gpt-6.3-astra", {}, { speed: "fast" }));
    expect(sent[0].service_tier).toBe("priority");
    expect(booked[0].tokens.speed).toBe("fast");
  });

  it("leaves a normal request alone", async () => {
    answers(claudeAnswer(), codexAnswer());
    await finish(await call("claude", "claude-opus-5-5"));
    await finish(await call("codex", "gpt-6.3-astra"));
    expect(sent).toEqual([{ speed: undefined, service_tier: undefined }, { speed: undefined, service_tier: undefined }]);
    expect(booked.every((entry) => !("speed" in entry.tokens))).toBe(true);
  });

  it.each([
    [429, "This request would exceed your fast mode rate limit"],
    [400, "Fast mode requires usage credits"],
    [529, "Overloaded"],
  ])("answers at standard speed after a %s and pauses fast mode", async (status, message) => {
    answers(refused(status, message), claudeAnswer("standard"), claudeAnswer("standard"));
    const first = await call("claude", "claude-opus-5-5", { fastMode: true });
    expect(first.success).toBe(true);
    expect(await finish(first)).toContain("ok");
    await finish(await call("claude", "claude-opus-5-5", { fastMode: true }));
    expect(sent.map((s) => s.speed)).toEqual(["fast", undefined, undefined]);
    expect(recorded).toEqual([]);
    expect(booked.every((entry) => !("speed" in entry.tokens))).toBe(true);
  });

  it("reports the account limit when standard speed is limited too, without a pause", async () => {
    answers(refused(429, "limit"), refused(429, "account limit"), claudeAnswer("fast"));
    expect(await call("claude", "claude-opus-5-5", { fastMode: true })).toMatchObject({ success: false, status: 429 });
    expect(recorded).toEqual([expect.objectContaining({ status: 429, message: "account limit" })]);
    await finish(await call("claude", "claude-opus-5-5", { fastMode: true }));
    expect(sent.at(-1).speed).toBe("fast");
  });

  it("does not repeat a request that is wrong at any speed", async () => {
    answers(refused(400, "prompt is too long: 1200000 tokens > 1000000 maximum"));
    expect(await call("claude", "claude-opus-5-5", { fastMode: true })).toMatchObject({ success: false, status: 400 });
    expect(sent).toHaveLength(1);
  });
});
