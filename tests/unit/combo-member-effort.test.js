import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), combos: {}, keyRecord: null, sent: [], settings: {}, aliases: {} }));

vi.mock("open-sse/utils/proxyFetch.js", async (original) => ({ ...(await original()), proxyAwareFetch: mocks.fetch, default: mocks.fetch }));
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false, ...mocks.settings }),
  getModelAliases: async () => mocks.aliases,
  getComboByName: async (name) => (mocks.combos[name] ? { name, models: mocks.combos[name] } : null),
  getProviderNodes: async () => [
    { id: "openai-compatible-chat-local", prefix: "local" },
    { id: "openai-compatible-responses-local", prefix: "responses" },
  ],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => mocks.keyRecord }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: vi.fn() }));
vi.mock("@/lib/db/repos/sessionsRepo.js", () => ({ ensureSessionStore: async () => {} }));
vi.mock("@/lib/keepAlive/setup.js", () => ({ ensureKeepAlive: () => {} }));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
}));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: async () => ({ connectionId: "c1", connectionName: "one", accessToken: "t", apiKey: "t" }),
  markAccountUnavailable: async () => ({ shouldFallback: false }),
  clearAccountError: vi.fn(),
  extractApiKey: () => (mocks.keyRecord ? "sk-test" : null),
  isValidApiKey: async () => true,
  accessLimitResponse: async () => null,
}));
vi.mock("@/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: async () => null,
  enforceKeyAccess: async () => null,
  filterAdapterModels: async (_access, models) => models,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: async (_p, c) => c, updateProviderCredentials: vi.fn() }));

const { handleChat } = await import("../../src/sse/handlers/chat.js");

const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const answer = (url) => (String(url).includes("/responses")
  ? sse([
      { type: "response.created", response: { id: "r", created_at: 1 } },
      { type: "response.output_item.done", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] } },
      { type: "response.completed", response: { id: "r", status: "completed", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ])
  : sse([{ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] }]));
const unavailable = () => new Response(JSON.stringify({ error: { message: "model unavailable" } }), { status: 400, headers: { "content-type": "application/json" } });

const send = async (path, body, headers = {}) => {
  const response = await handleChat(new Request(`http://localhost/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ stream: true, ...body }),
  }));
  await response.text();
  return response.status;
};
const post = (model, effort) => send("chat/completions", {
  model, messages: [{ role: "user", content: "hi" }], reasoning_effort: effort,
});
const wire = () => mocks.sent.map((body) => `${body.model}:${body.reasoning_effort ?? body.reasoning?.effort}`);

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  mocks.sent.length = 0;
  mocks.keyRecord = null;
  mocks.combos = {};
  mocks.settings = {};
  mocks.aliases = {};
  mocks.fetch.mockReset().mockImplementation(async (url, init) => {
    mocks.sent.push(JSON.parse(Buffer.from(init.body).toString()));
    return answer(url);
  });
  vi.stubGlobal("fetch", () => { throw new Error("no external requests in tests"); });
});

describe("effort suffix of a combo member", () => {
  it("member (max) overrides the client effort high", async () => {
    mocks.combos = { "effort-max": ["cx/gpt-6.2-sol(max)"] };
    expect(await post("effort-max", "high")).toBe(200);
    expect(wire()).toEqual(["gpt-6.2-sol:max"]);
  });

  it("fallback member (none) gets its own none, not the previous level", async () => {
    mocks.combos = { "effort-fallback": ["cx/gpt-6.2-sol(max)", "openai/gpt-5.4(none)"] };
    mocks.fetch.mockImplementationOnce(async (_url, init) => {
      mocks.sent.push(JSON.parse(Buffer.from(init.body).toString()));
      return unavailable();
    });
    expect(await post("effort-fallback", "high")).toBe(200);
    expect(wire()).toEqual(["gpt-6.2-sol:max", "gpt-5.4:none"]);
  });

  it("an explicit API key rule still wins over the member suffix", async () => {
    mocks.combos = { "effort-key": ["cx/gpt-6.2-sol(max)"] };
    mocks.keyRecord = { id: "k1", name: "test", forceRules: [{ model: "effort-key", effort: "low" }] };
    expect(await post("effort-key", "high")).toBe(200);
    expect(wire()).toEqual(["gpt-6.2-sol:low"]);
  });

  it("a member without suffix keeps the client effort", async () => {
    mocks.combos = { "effort-plain": ["cx/gpt-6.2-sol"] };
    expect(await post("effort-plain", "high")).toBe(200);
    expect(wire()).toEqual(["gpt-6.2-sol:high"]);
  });

  it("keeps the suffix on a nested combo", async () => {
    mocks.combos = { outer: ["inner(max)"], inner: ["local/local-model"] };
    expect(await post("outer", "high")).toBe(200);
    expect(wire()).toEqual(["local-model:max"]);
  });

  it("never reapplies an alias suffix after a key override", async () => {
    mocks.aliases = { shortcut: "cx/gpt-6.2-sol(high)" };
    mocks.keyRecord = { id: "k1", forceRules: [{ model: "shortcut", effort: "max" }] };
    expect(await post("shortcut", "low")).toBe(200);
    expect(wire()).toEqual(["gpt-6.2-sol:max"]);
  });
});

describe("effort on the wire", () => {
  it.each(["max", "xhigh", "medium", "low", "none", undefined])("uses the provider default only without a client choice (%s)", async (effort) => {
    mocks.settings = { providerThinking: { "openai-compatible-chat-local": { mode: "high" } } };
    expect(await post("local/private-model", effort)).toBe(200);
    expect(mocks.sent[0].reasoning_effort).toBe(effort ?? "high");
    expect(mocks.sent[0].reasoning).toBeUndefined();
  });

  it.each(["max", "none"])("uses nested effort for custom Responses (%s)", async (effort) => {
    expect(await send("responses", { model: "responses/private-model", input: "hi", reasoning: { effort } })).toBe(200);
    expect(mocks.sent[0].reasoning).toEqual({ effort });
    expect(mocks.sent[0].reasoning_effort).toBeUndefined();
  });

  it("translates Chat to a strict custom Responses payload", async () => {
    expect(await post("responses/mimo-v2.6", "max")).toBe(200);
    expect(mocks.sent[0].reasoning.effort).toBe("max");
    expect(mocks.sent[0].input).toHaveLength(1);
    for (const key of ["messages", "thinking", "reasoning_effort"]) expect(mocks.sent[0][key]).toBeUndefined();
  });

  it("does not re-enable a disabled model from a stale high effort", async () => {
    expect(await send("messages", {
      model: "local/private-model", thinking: { type: "disabled" }, output_config: { effort: "high" },
      messages: [{ role: "user", content: "hi" }],
    })).toBe(200);
    expect(wire()).toEqual(["private-model:none"]);
  });

  it("uses the latest mid-conversation effort for Codex", async () => {
    expect(await send("messages", {
      model: "cx/gpt-6.3-astra", thinking: { type: "adaptive" }, output_config: { effort: "high" },
      messages: [{ role: "user", content: "hi" }, { role: "system", content: [], output_config: { effort: "max" } }],
    })).toBe(200);
    expect(wire()).toEqual(["gpt-6.3-astra:max"]);
  });

  it("keeps a native Codex summary while applying a combo suffix", async () => {
    mocks.combos = { native: ["cx/gpt-5.6-sol(max)"] };
    expect(await send("responses", {
      model: "native", input: "hi", reasoning: { effort: "high", summary: "detailed" },
    }, { "user-agent": "codex-cli" })).toBe(200);
    expect(mocks.sent[0].reasoning).toEqual({ effort: "max", summary: "detailed" });
    expect(mocks.sent[0].reasoning_effort).toBeUndefined();
  });
});
