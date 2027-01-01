// Rules of the Limits page reach a model however it was asked for, and end on time.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ kv: new Map(), resets: [], combos: {}, aliases: {}, settings: {}, connections: [], core: null }));
mocks.core = vi.fn();
vi.mock("@/lib/db/helpers/kvStore.js", () => ({ makeKv: (scope) => ({
  get: async (key) => mocks.kv.get(`${scope}|${key}`) ?? null,
  getAll: async () => Object.fromEntries([...mocks.kv].filter(([key]) => key.startsWith(`${scope}|`)).map(([key, value]) => [key.slice(scope.length + 1), value])),
  set: async (key, value) => { mocks.kv.set(`${scope}|${key}`, value); },
  remove: async (key) => { mocks.kv.delete(`${scope}|${key}`); },
}) }));
vi.mock("@/lib/db/driver.js", () => ({ getAdapter: async () => ({ get: (_sql, [provider, since]) => mocks.resets.find((r) => r.provider === provider && r.at > since), all: () => [], run: () => {} }) }));
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false, ...mocks.settings }), getModelAliases: async () => mocks.aliases, getComboByName: async (name) => mocks.combos[name] || null,
  getProviderNodes: async () => [], getCombos: async () => [], getProviderConnections: async ({ provider } = {}) => mocks.connections.filter((c) => !provider || c.provider === provider),
  getProviderConnectionById: async () => null, getCustomModels: async () => [], getProxyPools: async () => [], updateProviderConnection: vi.fn(), validateApiKey: async () => false,
}));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: async () => ({}), pickProxyPoolId: vi.fn() }));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: vi.fn() }));
vi.mock("@/lib/db/repos/sessionsRepo.js", () => ({ ensureSessionStore: async () => {} }));
vi.mock("@/lib/db/repos/comboSpreadRepo.js", () => ({ loadSpreadHomes: async () => [], saveSpreadHomes: async () => {} }));
vi.mock("@/lib/keepAlive/setup.js", () => ({ ensureKeepAlive: () => {} }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/keyAccess.js", () => ({ getKeyAccessContext: async () => null, enforceKeyAccess: async () => null, filterAdapterModels: async (_a, models) => models }));
vi.mock("@/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: async (_p, c) => c, updateProviderCredentials: vi.fn() }));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.core }));

const { leadsBack, limitRuleFor, listLimitRules, removeLimitRule, saveLimitRule } = await import("../../src/lib/limitRules.js");
const { normalizeLimitRule, ruleText } = await import("../../src/shared/utils/limitRuleModel.js");
const { summarize } = await import("../../src/lib/limitUsage.js");
const { speedOf } = await import("../../src/lib/limitSpeed.js");
const { runwayWithout } = await import("../../src/shared/utils/runway.js");
const { handleChat } = await import("../../src/sse/handlers/chat.js");

const HOUR = 3600000;
const inHours = (n) => new Date(Date.now() + n * HOUR).toISOString();
const rule = (over) => ({ provider: "codex", model: "gpt-6.3-astra", maxEffort: null, to: null, until: null, onReset: false, createdAt: inHours(0), ...over });
const account = (id, provider) => ({ id, name: id, provider, priority: 1, isActive: true, authType: "apikey", apiKey: `k-${id}`, providerSpecificData: {} });
const ask = (model) => handleChat(new Request("http://router/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }] }) }));
const served = () => mocks.core.mock.calls.map(([o]) => [o.modelInfo.provider, o.modelInfo.model, o.connectionId, o.maxEffort]);

beforeEach(() => {
  mocks.kv.clear(); mocks.resets = []; mocks.combos = {}; mocks.aliases = {}; mocks.settings = {};
  mocks.connections = [account("cx1", "codex"), account("cc1", "claude"), account("go1", "opencode-go")];
  global._limitRules.at = 0;
  mocks.core.mockReset().mockImplementation(async () => ({ success: true, response: new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { headers: { "content-type": "application/json" } }) }));
});

describe("requests", () => {
  it("lowers the effort of a model and leaves others alone", async () => {
    await saveLimitRule(rule({ maxEffort: "high" }));
    await ask("cx/gpt-6.3-astra"); await ask("cx/gpt-6.2-sol");
    expect(served()).toEqual([["codex", "gpt-6.3-astra", "cx1", "high"], ["codex", "gpt-6.2-sol", "cx1", null]]);
  });

  it("sends a model somewhere else, with the effort limit", async () => {
    await saveLimitRule(rule({ to: "ocg/deepseek-v4.1-flash", maxEffort: "medium" }));
    await ask("cx/gpt-6.3-astra");
    expect(served()).toEqual([["opencode-go", "deepseek-v4.1-flash", "go1", "medium"]]);
  });

  it("catches the model in a combo, also with chosen accounts, and keeps the stricter effort", async () => {
    const steps = [{ model: "cx/gpt-6.3-astra", accounts: ["cx1"], maxEffort: "low" }];
    mocks.combos.astri = { name: "astri", steps, models: ["cx/gpt-6.3-astra"] };
    await saveLimitRule(rule({ to: "cc/claude-opus-5-6", maxEffort: "high" }));
    expect((await ask("astri")).status).toBe(200);
    expect(served()).toEqual([["claude", "claude-opus-5-6", "cc1", "low"]]);
  });

  it("can send a model to a combo", async () => {
    mocks.combos.cheap = { name: "cheap", models: ["ocg/deepseek-v4.1-flash"] };
    await saveLimitRule(rule({ to: "cheap" }));
    await ask("cx/gpt-6.3-astra");
    expect(served()).toEqual([["opencode-go", "deepseek-v4.1-flash", "go1", null]]);
  });

  it("follows a chain once and never runs in a circle", async () => {
    await saveLimitRule(rule({ to: "cc/claude-opus-5-6" }));
    await saveLimitRule(rule({ provider: "claude", model: "claude-opus-5-6", to: "cx/gpt-6.3-astra" }));
    await ask("cx/gpt-6.3-astra");
    expect(served()).toEqual([["codex", "gpt-6.3-astra", "cx1", null]]);
  });
});

describe("how long a rule lasts", () => {
  it("ends at its time and is removed", async () => {
    await saveLimitRule(rule({ maxEffort: "high", until: inHours(-0.01) }));
    expect(await limitRuleFor("codex", "gpt-6.3-astra")).toBeNull();
    expect(await listLimitRules()).toEqual([]);
    expect(mocks.kv.size).toBe(0);
  });
  it("ends with an early reset when it was set until the reset", async () => {
    await saveLimitRule(rule({ maxEffort: "high", until: inHours(50), onReset: true, createdAt: inHours(-2) }));
    await saveLimitRule(rule({ model: "gpt-6.2-sol", maxEffort: "high", createdAt: inHours(-2) }));
    expect(await listLimitRules()).toHaveLength(2);
    mocks.resets = [{ provider: "claude", at: inHours(-1) }, { provider: "codex", at: inHours(-3) }]; global._limitRules.at = 0;
    expect(await listLimitRules()).toHaveLength(2);
    mocks.resets.push({ provider: "codex", at: inHours(-1) }); global._limitRules.at = 0;
    expect((await listLimitRules()).map((r) => r.model)).toEqual(["gpt-6.2-sol"]);
  });
  it("is gone at once after it was removed", async () => {
    await saveLimitRule(rule({ maxEffort: "high" }));
    expect(await limitRuleFor("codex", "gpt-6.3-astra")).toMatchObject({ maxEffort: "high" });
    await removeLimitRule("codex", "gpt-6.3-astra");
    expect(await limitRuleFor("codex", "gpt-6.3-astra")).toBeNull();
  });
});

describe("checks before saving", () => {
  it("needs a model, an action and a valid end", () => {
    expect(normalizeLimitRule({ provider: "codex", model: "m", maxEffort: "high", to: "", until: null })).toMatchObject({ ok: true, rule: { maxEffort: "high", to: null, until: null, onReset: false } });
    for (const bad of [null, {}, { provider: "codex", model: "m" }, { provider: "codex", model: "m", maxEffort: "huge" }, { provider: "codex", model: "m", to: "a b" }, { provider: "codex", model: "m", to: "x", until: inHours(-1) }, { provider: "codex", model: "m", to: "x", until: "soon" }]) expect(normalizeLimitRule(bad).ok).toBe(false);
    expect(ruleText({ to: "cc/opus", maxEffort: "high" })).toBe("sent to cc/opus, effort up to high");
  });
  it("finds a way back to the same model, through combos and other rules", async () => {
    const map = { same: [["codex", "gpt-6.3-astra"]], other: [["claude", "opus"]], combo: [["claude", "opus"], ["codex", "gpt-6.3-astra"]], "cx/gpt-6.3-astra": [["codex", "gpt-6.3-astra"]] };
    const targetsOf = async (name) => (map[name] || []).map(([provider, model]) => ({ provider, model }));
    const back = (to) => leadsBack(rule({ to }), targetsOf);
    expect([await back("same"), await back("combo"), await back("other")]).toEqual([true, true, false]);
    await saveLimitRule(rule({ provider: "claude", model: "opus", to: "cx/gpt-6.3-astra" }));
    expect(await back("other")).toBe(true);
  });
});

describe("numbers of the page", () => {
  const row = (over) => ({ provider: "codex", model: "astra", apiKey: "a", asked: "astri", effort: "xhigh", requests: 10, cost: 9, input: 90, output: 10, cached: 0, ...over });
  it("shows shares by cost, and by tokens where nothing has a price", () => {
    const keys = new Map([["a", "backend"], ["b", "research"]]);
    const { codex, free } = summarize([row(), row({ apiKey: "b", effort: "high", asked: "cx/astra", cost: 1 }), row({ model: "mini", cost: 0.01 }), row({ provider: "free", cost: 0, input: 20, output: 10 }), row({ provider: "free", model: "b", apiKey: "gone", cost: 0, input: 10, output: 0 })], keys);
    expect(codex.models).toHaveLength(1);
    expect(codex.otherModels).toBe(1);
    expect(codex.models[0]).toMatchObject({ model: "astra", requests: 20, efforts: [{ name: "xhigh", share: 0.9 }, { name: "high", share: 0.1 }], keys: [{ name: "backend", share: 0.9 }, { name: "research", share: 0.1 }] });
    expect(free.models.map((m) => [m.model, m.share, m.keys[0].name])).toEqual([["astra", 0.75, "backend"], ["b", 0.25, "Unknown key"]]);
  });
  it("tells how much of the use an effort limit can change", () => {
    const astra = summarize([row({ requests: 5593, input: 2465.7e6, cached: 2459e6, output: 1.19e6 })], new Map()).codex.models[0];
    expect(Math.round(astra.context / 1000)).toBe(441);
    expect(astra.outputShare).toBeCloseTo(0.044, 2);
    expect(summarize([row({ requests: 1, input: 100, cached: 0, output: 1000 })], new Map()).codex.models[0].outputShare).toBeGreaterThan(0.9);
  });
  it("reads a typical speed that outliers do not move", () => {
    const answer = (tps, ttftMs) => ({ outputTokens: tps * 2, genMs: 2000, ttftMs, contextTokens: 1000 });
    const rows = [...Array.from({ length: 18 }, (_, i) => answer(100 + i, 1000)), answer(5000, 90000), { outputTokens: 5, genMs: 1, ttftMs: 1000, contextTokens: 9 }];
    const speed = speedOf(rows);
    expect(speed.requests).toBe(20);
    expect(speed.tps.median).toBeCloseTo(109);
    expect(speed.tps.high).toBeLessThan(200);
    expect(speed.ttft.median).toBe(1);
    expect(speedOf([])).toEqual({ requests: 0, tps: null, ttft: null, context: null });
  });
  it("tells what a provider gains when a share of its use moves", () => {
    const now = Date.now(), runway = { state: "ends", hours: 2, endsAt: inHours(2), resetAt: inHours(100) };
    expect(runwayWithout(runway, 0.5, now)).toMatchObject({ state: "ends", hours: 4 });
    expect(runwayWithout(runway, 0.99, now).state).toBe("lasts");
    expect(runwayWithout(runway, 1, now)).toMatchObject({ state: "lasts", hours: null });
    expect(runwayWithout({ ...runway, resetAt: null }, 1, now).state).toBe("idle");
    expect(runwayWithout({ state: "spent" }, 1, now).state).toBe("spent");
  });
});
