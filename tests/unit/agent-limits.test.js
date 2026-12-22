// Admin-set caps on concurrent agents per provider and per model: a slot is
// taken before account selection and must come back on every end path.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: {},
  combos: {},
  getProviderCredentials: vi.fn(),
  markAccountUnavailable: vi.fn(),
  handleChatCore: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => mocks.settings,
  updateSettings: async (updates) => Object.assign(mocks.settings, updates),
  getModelAliases: async () => ({}),
  getComboByName: async (name) => (mocks.combos[name] ? { name, models: mocks.combos[name] } : null),
  getProviderNodes: async () => [],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
  validateApiKey: async () => false,
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: mocks.markAccountUnavailable,
  clearAccountError: vi.fn(),
  extractApiKey: () => null,
  isValidApiKey: async () => true,
  accessLimitResponse: async () => null,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.handleChatCore }));

const slots = await import("../../src/sse/services/agentSlots.js");
const { acquireAgentSlot, getAgentSlotStatus, wakeAgentSlots, AGENT_SLOT_WAIT_MS } = slots;
const { handleChat } = await import("../../src/sse/handlers/chat.js");
const route = await import("../../src/app/api/providers/[id]/agent-limits/route.js");

const limits = (max, models = {}, provider = "claude") => { mocks.settings.agentLimits = { [provider]: { max, models } }; };
const take = (modelId, extra = {}) => acquireAgentSlot({ providerId: "claude", modelId, ...extra });
const total = (provider = "claude") => getAgentSlotStatus(provider).inFlight.total;
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await tick(); expect(check()).toBeTruthy(); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.settings = { requireApiKey: false };
  mocks.combos = {};
  mocks.getProviderCredentials.mockImplementation(async (_p, excluded) =>
    excluded?.has("a") ? (excluded.has("b") ? null : { connectionId: "b" }) : { connectionId: "a" });
  mocks.markAccountUnavailable.mockResolvedValue({ shouldFallback: true });
  global._agentSlots.running.clear();
  global._agentSlots.queue.length = 0;
});
afterEach(() => { vi.useRealTimers(); });

describe("agent slots", () => {
  it("enforces the provider limit", async () => {
    limits(2);
    await take("m1"); await take("m2");
    const third = await take("m3", { waitMs: 0 });
    expect(third.blocked).toEqual({ scope: "claude", running: 2, max: 2 });
  });

  it("enforces the model limit, and the lower remaining of both wins", async () => {
    limits(3, { m1: 1 });
    await take("m1");
    expect((await take("m1", { waitMs: 0 })).blocked).toEqual({ scope: "claude/m1", running: 1, max: 1 });
    await take("m2"); await take("m2");
    expect((await take("m2", { waitMs: 0 })).blocked.scope).toBe("claude");
  });

  it("counts requests that started before a limit existed", async () => {
    await take("m1"); await take("m1");
    limits(2);
    expect((await take("m1", { waitMs: 0 })).blocked.running).toBe(2);
    expect(total()).toBe(2);
  });

  it("admits waiters in order", async () => {
    limits(1);
    const first = await take("m1");
    const order = [];
    const second = take("m1").then((s) => { order.push(2); return s; });
    await tick();
    const third = take("m1").then((s) => { order.push(3); return s; });
    await tick();
    expect(getAgentSlotStatus("claude").waiting).toBe(2);
    first.release();
    (await second).release();
    (await third).release();
    expect(order).toEqual([2, 3]);
    expect(total()).toBe(0);
  });

  it("does not let a model-blocked waiter block other models", async () => {
    limits(2, { m1: 1 });
    const a = await take("m1");
    const b = await take("m2");
    const stuck = take("m1");
    await tick();
    const other = take("m2");
    await tick();
    b.release();
    expect((await other).release).toBeTypeOf("function");
    expect(getAgentSlotStatus("claude").waiting).toBe(1);
    a.release();
    expect((await stuck).release).toBeTypeOf("function");
  });

  it("wakes waiters when the limit is raised", async () => {
    limits(1);
    await take("m1");
    const waiting = take("m1");
    await tick();
    limits(2);
    await wakeAgentSlots();
    expect((await waiting).release).toBeTypeOf("function");
  });

  it("drops a waiter whose client aborts", async () => {
    limits(1);
    await take("m1");
    const abort = new AbortController();
    const waiting = take("m1", { signal: abort.signal });
    await tick();
    abort.abort();
    expect((await waiting).aborted).toBe(true);
    expect(getAgentSlotStatus("claude").waiting).toBe(0);
    expect(total()).toBe(1);
  });

  it("gives up after the wait time", async () => {
    limits(1);
    await take("m1");
    vi.useFakeTimers();
    const waiting = take("m1");
    await vi.advanceTimersByTimeAsync(AGENT_SLOT_WAIT_MS);
    const result = await waiting;
    expect(result.blocked.max).toBe(1);
    expect(result.waitedMs).toBe(AGENT_SLOT_WAIT_MS);
    expect(getAgentSlotStatus("claude").waiting).toBe(0);
  });

  it("releases only once", async () => {
    const a = await take("m1");
    await take("m1");
    a.release(); a.release();
    expect(total()).toBe(1);
  });
});

const post = (model = "cc/claude-opus-5-5", { headers = {}, signal } = {}) => new Request("http://localhost/v1/messages", {
  method: "POST",
  signal,
  headers: { "Content-Type": "application/json", "anthropic-version": "2023-06-01", ...headers },
  body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: "user", content: "hi" }] }),
});
const success = () => ({ success: true, response: new Response("ok", { status: 200 }) });
const failure = (status = 500) => ({ success: false, status, error: "boom", response: new Response("boom", { status }) });
// A streaming answer: the upstream slot stays open until the test ends it.
function streaming() {
  const stream = {};
  mocks.handleChatCore.mockImplementationOnce(async (args) => {
    args.onSlotStarted();
    stream.end = args.onSlotReleased;
    return success();
  });
  return stream;
}
const full = () => limits(1, {});

describe("handleChat with agent limits", () => {
  it("holds nothing after a non-stream success", async () => {
    mocks.handleChatCore.mockImplementationOnce(async (args) => {
      args.onSlotStarted(); args.onSlotReleased();
      return success();
    });
    expect((await handleChat(post())).status).toBe(200);
    expect(total()).toBe(0);
  });

  it("holds the slot until the stream ends or is aborted", async () => {
    const stream = streaming();
    await handleChat(post());
    expect(total()).toBe(1);
    stream.end(); stream.end();
    expect(total()).toBe(0);
  });

  it("releases an answer that never reached the upstream slot", async () => {
    mocks.handleChatCore.mockResolvedValueOnce(success());
    await handleChat(post());
    expect(total()).toBe(0);
  });

  it("keeps one slot across account attempts and frees it on errors", async () => {
    const seen = [];
    mocks.handleChatCore.mockImplementation(async (args) => {
      args.onSlotStarted(); args.onSlotReleased();
      seen.push(total());
      return failure(500);
    });
    expect((await handleChat(post())).status).toBe(500);
    expect(seen).toEqual([1, 1]);
    expect(total()).toBe(0);
  });

  it("releases after a client abort and after an exception", async () => {
    mocks.handleChatCore.mockResolvedValueOnce(failure(499));
    await handleChat(post());
    expect(total()).toBe(0);
    mocks.handleChatCore.mockRejectedValueOnce(new Error("kaputt"));
    await expect(handleChat(post())).rejects.toThrow("kaputt");
    expect(total()).toBe(0);
  });

  it("releases when there are no credentials", async () => {
    mocks.getProviderCredentials.mockResolvedValue(null);
    expect((await handleChat(post())).status).toBe(404);
    expect(total()).toBe(0);
  });

  it("answers 429 at once with X-Wait-For-Slot: false, without touching accounts", async () => {
    full();
    await take("other");
    const res = await handleChat(post("cc/claude-opus-5-5", { headers: { "X-Wait-For-Slot": "false" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect((await res.json()).error.message).toBe("Agent limit reached for claude: 1 of 1 running");
    expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
    expect(mocks.markAccountUnavailable).not.toHaveBeenCalled();
  });

  it("matches the model limit without thinking suffix", async () => {
    limits(null, { "claude-opus-5-5": 1 });
    await take("claude-opus-5-5");
    const res = await handleChat(post("cc/claude-opus-5-5(high)", { headers: { "X-Wait-For-Slot": "false" } }));
    expect((await res.json()).error.message).toBe("Agent limit reached for claude/claude-opus-5-5: 1 of 1 running");
  });

  it("queues a direct request and serves it when a slot frees", async () => {
    full();
    const held = await take("other");
    mocks.handleChatCore.mockResolvedValueOnce(success());
    const pending = handleChat(post());
    await until(() => getAgentSlotStatus("claude").waiting === 1);
    held.release();
    expect((await pending).status).toBe(200);
    expect(total()).toBe(0);
  });

  it("answers 499 when the client leaves the queue", async () => {
    full();
    await take("other");
    const abort = new AbortController();
    const pending = handleChat(post(undefined, { signal: abort.signal }));
    await until(() => getAgentSlotStatus("claude").waiting === 1);
    abort.abort();
    expect((await pending).status).toBe(499);
    expect(total()).toBe(1);
  });

  it("lets a combo fall through to the next member without waiting", async () => {
    mocks.combos.duo = ["cc/claude-opus-5-5", "openai/gpt-x"];
    full();
    await take("other");
    mocks.handleChatCore.mockResolvedValueOnce(success());
    const res = await handleChat(post("duo"));
    expect(res.status).toBe(200);
    expect(mocks.handleChatCore.mock.calls[0][0].modelInfo.provider).toBe("openai");
    expect(mocks.markAccountUnavailable).not.toHaveBeenCalled();
    expect(total("openai")).toBe(0);
  });

  it.each(["fallback", "fusion"])("answers 429 when every member of a %s combo is full", async (strategy) => {
    mocks.settings.comboStrategy = strategy;
    mocks.combos.duo = ["cc/claude-opus-5-5", "cc/claude-fable-5-2"];
    full();
    await take("other");
    const res = await handleChat(post("duo"));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect((await res.json()).error.message).toContain("Agent limit reached for claude");
  });
});

describe("agent-limits route", () => {
  const ctx = (id = "cc") => ({ params: Promise.resolve({ id }) });
  const put = (body, id) => route.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body) }), ctx(id));

  it("saves under the resolved id, drops empty entries and reports usage", async () => {
    await take("m1");
    const res = await put({ max: 4, models: { m1: 2, m2: null, m3: "" } });
    expect(await res.json()).toEqual({
      success: true,
      data: { max: 4, models: { m1: 2 }, inFlight: { total: 1, models: { m1: 1 } }, waiting: 0 },
      message: "",
    });
    expect(mocks.settings.agentLimits).toEqual({ claude: { max: 4, models: { m1: 2 } } });
  });

  it("removes the provider key when nothing is left", async () => {
    limits(3);
    const res = await put({ max: "", models: {} });
    expect((await res.json()).data.max).toBeNull();
    expect(mocks.settings.agentLimits).toEqual({});
  });

  it.each([
    { max: 0 }, { max: 1001 }, { max: 1.5 }, { max: "3" }, { models: [] }, { models: { m: -1 } }, null,
  ])("rejects %j", async (body) => {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect((await res.json())).toMatchObject({ success: false, data: null });
    expect(mocks.settings.agentLimits).toBeUndefined();
  });
});
