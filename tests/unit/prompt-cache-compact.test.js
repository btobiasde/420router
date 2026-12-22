// A compact request is the largest one of a conversation. It must keep the exact
// tools/system/messages prefix of the turns before it, otherwise the whole context
// is written to the cache again.
import { describe, it, expect, vi, beforeEach } from "vitest";

const sent = [];
vi.mock("../../open-sse/executors/index.js", async (orig) => ({
  ...(await orig()),
  getExecutor: () => ({
    execute: async ({ body }) => {
      sent.push(JSON.parse(JSON.stringify(body)));
      return { response: new Response("{}", { status: 400 }), url: "http://x", headers: {}, transformedBody: body };
    },
    parseError: () => ({ status: 400, message: "stop" }),
  }),
}));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(), appendRequestLog: vi.fn(async () => {}), saveRequestDetail: vi.fn(async () => {}), saveRequestUsage: vi.fn(async () => {}),
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");
const { normalizeClaudePassthrough, supportsPerMessageEffort } = await import("../../open-sse/translator/formats/claude.js");
const { selectAnthropicBeta } = await import("../../open-sse/providers/shared.js");

const COMPACT = "Your task is to create a detailed summary of the conversation so far.";
const EFFORT_LOW = { role: "system", content: [], output_config: { effort: "low" } };
const text = (t) => [{ type: "text", text: t }];
const request = (model, last) => ({
  model, max_tokens: 1000, stream: true, thinking: { type: "adaptive" }, output_config: { effort: "high" },
  system: [{ type: "text", text: "You are an agent." }, { type: "text", text: "Rules.", cache_control: { type: "ephemeral" } }],
  tools: [{ name: "read", description: "d", input_schema: { type: "object", properties: {} } }],
  messages: [{ role: "user", content: text("Hi") }, { role: "assistant", content: text("Hello.") }, { role: "user", content: text(last) }],
});

async function send(provider, model, last) {
  sent.length = 0;
  const body = request(model, last);
  await handleChatCore({
    body, modelInfo: { provider, model }, credentials: { accessToken: "sk-ant-oat-test", connectionId: "c1" },
    clientRawRequest: { endpoint: "/v1/messages", body, headers: { "user-agent": "claude-cli/2.1.322 (external, cli)", "x-app": "cli" } },
    userAgent: "claude-cli/2.1.322 (external, cli)", connectionId: "c1",
    cavemanEnabled: true, cavemanLevel: "lite", ponytailEnabled: true, ponytailLevel: "lite",
    customPromptEnabled: true, customPrompt: "House rules.",
  });
  return sent[0];
}

describe("compact request keeps the cached prefix", () => {
  beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });

  it("Claude: same system, tools, effort and history as the turn before", async () => {
    const turn = await send("claude", "claude-opus-5-6", "Next step.");
    const compact = await send("claude", "claude-opus-5-6", COMPACT);
    expect(JSON.stringify(turn.system)).toContain("House rules.");
    expect(compact.system).toEqual(turn.system);
    expect(compact.tools).toEqual(turn.tools);
    expect(compact.thinking).toEqual(turn.thinking);
    expect(compact.output_config).toEqual(turn.output_config);
    expect(compact.messages.slice(0, 2)).toEqual(turn.messages.slice(0, 2));
    expect(compact.messages.at(-1)).toEqual(EFFORT_LOW);
  });

  it("OpenAI-compatible: same system message as the turn before", async () => {
    const turn = await send("openai-compatible-chat-test", "some-model", "Next step.");
    const compact = await send("openai-compatible-chat-test", "some-model", COMPACT);
    expect(turn.messages[0].role).toBe("system");
    expect(turn.messages[0].content).toContain("House rules.");
    expect(compact.messages.slice(0, 3)).toEqual(turn.messages.slice(0, 3));
  });
});

describe("compact effort", () => {
  beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });

  it("older models and other providers keep the top-level effort", () => {
    for (const [model, provider] of [["claude-opus-4-8", "claude"], ["claude-opus-5-6", "anthropic-compatible-x"]]) {
      const out = normalizeClaudePassthrough(request(model, COMPACT), model, provider);
      expect(out.output_config.effort).toBe("low");
      expect(out.messages.some((m) => m.role === "system")).toBe(false);
    }
  });

  it("knows the models that accept an effort per message", () => {
    for (const m of ["claude-opus-5", "claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2", "claude-haiku-5-5"]) expect(supportsPerMessageEffort(m, "claude")).toBe(true);
    for (const m of ["claude-sonnet-5", "claude-fable-5", "claude-opus-4-8", "claude-haiku-4-5"]) expect(supportsPerMessageEffort(m, "claude")).toBe(false);
  });

  it("sends the beta flag only with such a message", () => {
    const flag = "mid-conversation-output-config-2026-07-01";
    expect(selectAnthropicBeta("claude-opus-5-6", { messages: [EFFORT_LOW] })).toContain(flag);
    expect(selectAnthropicBeta("claude-opus-5-6", { messages: [{ role: "user", content: "x" }] })).not.toContain(flag);
  });
});
