// Combo steps: which accounts a step may use, what is skipped when a plan is
// full, and that a request returns to the plan when every later step fails.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ connections: [], combos: {}, aliases: {}, settings: {}, core: null, update: null }));
mocks.core = vi.fn();
mocks.update = vi.fn();
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false, ...mocks.settings }),
  getModelAliases: async () => mocks.aliases,
  getComboByName: async (name) => mocks.combos[name] || null,
  getProviderNodes: async ({ type } = {}) => (!type || type === "openai-compatible" ? [{ id: "openai-compatible-chat-os", prefix: "os" }] : []),
  getCombos: async () => [],
  getProviderConnections: async ({ provider } = {}) => mocks.connections.filter((c) => !provider || c.provider === provider),
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
  getProxyPools: async () => [],
  updateProviderConnection: mocks.update,
  validateApiKey: async () => false,
}));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: async () => ({}), pickProxyPoolId: vi.fn() }));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: vi.fn() }));
vi.mock("@/lib/db/repos/sessionsRepo.js", () => ({ ensureSessionStore: async () => {} }));
vi.mock("@/lib/keepAlive/setup.js", () => ({ ensureKeepAlive: () => {} }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: async () => null, enforceKeyAccess: async () => null, filterAdapterModels: async (_a, models) => models,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: async (_p, c) => c, updateProviderCredentials: vi.fn() }));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.core }));

const { activeModels, alignSteps, allStepsOff, normalizeSteps } = await import("../../src/lib/combos/steps.js");
const { handleChat } = await import("../../src/sse/handlers/chat.js");
const { trackPendingRequest } = await import("../../src/lib/db/repos/usageRepo.js");

const OS = "openai-compatible-chat-os";
const FLASH = "os/deepseek/flash";
const BUSY = '[429]: {"error":{"code":"plan_slots_busy"}}';
const account = (id, provider, maxAgents) => ({ id, name: id, provider, isActive: true, authType: "apikey", apiKey: "k", providerSpecificData: { maxAgents } });
const combo = (name, steps) => { mocks.combos[name] = { name, steps, models: activeModels(steps) }; };
const ask = (model = "chain") => handleChat(new Request("http://router/v1/chat/completions", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }] }),
}));
const calls = () => mocks.core.mock.calls.map(([options]) => [options.connectionId, options.credentials.noSlotWait]);
const ok = () => ({ success: true, response: new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { headers: { "content-type": "application/json" } }) });
const fail = (status, error) => ({ success: false, status, error, response: new Response(JSON.stringify({ error: { message: error } }), { status }) });

beforeEach(() => {
  mocks.core.mockReset().mockImplementation(async () => ok());
  mocks.update.mockClear();
  mocks.combos = {};
  mocks.aliases = {};
  mocks.settings = {};
  mocks.connections = [account("plan", OS, 2), account("payg", OS), account("go", "opencode-go")];
  for (const id of ["plan", "payg", "go"]) delete global._pendingRequests.byAccount[id];
  combo("chain", [
    { model: FLASH, accounts: ["plan"] },
    { model: "ocg/deepseek-flash", accounts: ["go"] },
    { model: FLASH, accounts: ["payg"] },
  ]);
});
const fillPlan = () => { trackPendingRequest("m", OS, "plan", true); trackPendingRequest("m", OS, "plan", true); };

describe("routing through steps", () => {
  it("starts with the first step and never queues there while more steps follow", async () => {
    expect((await ask()).status).toBe(200);
    expect(calls()).toEqual([["plan", true]]);
  });

  it("skips a full plan without calling it", async () => {
    fillPlan();
    expect((await ask()).status).toBe(200);
    expect(calls()).toEqual([["go", false]]);
  });

  it("uses the same model again with the account of the later step", async () => {
    fillPlan();
    mocks.core.mockImplementationOnce(async () => fail(429, "usage limit"));
    expect((await ask()).status).toBe(200);
    expect(calls().map(([id]) => id)).toEqual(["go", "payg"]);
  });

  it("moves on when the plan refuses although a slot looked free", async () => {
    mocks.core.mockImplementationOnce(async () => fail(429, BUSY));
    expect((await ask()).status).toBe(200);
    expect(calls().map(([id]) => id)).toEqual(["plan", "go"]);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("queues on the full plan when every later step failed", async () => {
    fillPlan();
    mocks.core.mockImplementationOnce(async () => fail(429, "usage limit")).mockImplementationOnce(async () => fail(402, "insufficient_credits"));
    expect((await ask()).status).toBe(200);
    expect(calls()).toEqual([["go", false], ["payg", false], ["plan", false]]);
  });

  it("does not queue for a request that is itself invalid", async () => {
    fillPlan();
    mocks.core.mockImplementation(async () => fail(400, "invalid body"));
    expect((await ask()).status).toBe(400);
    expect(calls().map(([id]) => id)).toEqual(["go", "payg"]);
  });

  it("queues when the plan is the only step", async () => {
    combo("chain", [{ model: FLASH, accounts: ["plan"] }]);
    fillPlan();
    expect((await ask()).status).toBe(200);
    expect(calls()).toEqual([["plan", false]]);
  });

  it("ignores rewrite rules only for steps with chosen accounts", async () => {
    mocks.aliases = { "ocg/deepseek-flash": FLASH };
    fillPlan();
    await ask();
    expect(calls().map(([id]) => id)).toEqual(["go"]);
    mocks.core.mockClear();
    combo("chain", [{ model: "ocg/deepseek-flash" }]);
    await ask();
    expect(calls().map(([id]) => id)).toEqual(["payg"]);
  });

  it("does not wait for a limit that ends within seconds while more steps follow", async () => {
    mocks.connections[2]["modelLock_deepseek-flash"] = new Date(Date.now() + 5000).toISOString();
    fillPlan();
    const startedAt = Date.now();
    await ask();
    expect(calls().map(([id]) => id)).toEqual(["payg"]);
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it("never uses another account when the chosen one is gone", async () => {
    combo("chain", [{ model: FLASH, accounts: ["deleted"] }, { model: "ocg/deepseek-flash" }]);
    await ask();
    expect(calls().map(([id]) => id)).toEqual(["go"]);
  });

  it("passes the next outer step on to a nested combo", async () => {
    combo("inner", [{ model: FLASH, accounts: ["plan"] }]);
    combo("outer", [{ model: "inner" }, { model: FLASH, accounts: ["payg"] }]);
    fillPlan();
    await ask("outer");
    expect(calls().map(([id]) => id)).toEqual(["payg"]);
  });

  it("works for combos without stored steps", async () => {
    mocks.combos.plain = { name: "plain", models: [FLASH] };
    fillPlan();
    expect((await ask("plain")).status).toBe(200);
    expect(calls().map(([id]) => id)).toEqual(["payg"]);
  });
});

describe("step list", () => {
  it("cleans up input", () => {
    expect(normalizeSteps([" a/b ", { model: "a/c", accounts: ["1", "1", 2, ""], off: false, x: 1 }, { model: "" }, null, { model: "a/d", off: true }]))
      .toEqual([{ model: "a/b" }, { model: "a/c", accounts: ["1"] }, { model: "a/d", off: true }]);
    expect(normalizeSteps("nope")).toEqual([]);
    expect(allStepsOff([{ model: "a/b", off: true }])).toBe(true);
    expect(allStepsOff([])).toBe(false);
  });

  it("keeps accounts when only the model version changed, drops them for another provider", () => {
    const steps = [{ model: "os/a", accounts: ["1"] }, { model: "x/off", off: true }, { model: "os/b", accounts: ["2"] }];
    expect(alignSteps(steps, ["os/a2", "cc/b"])).toEqual([{ model: "os/a2", accounts: ["1"] }, { model: "x/off", off: true }, { model: "cc/b" }]);
    expect(alignSteps(steps, ["os/b"])).toEqual([{ model: "os/b", accounts: ["2"] }]);
    expect(alignSteps([], ["os/b"])).toEqual([{ model: "os/b" }]);
  });
});

describe("storage", () => {
  const before = process.env.DATA_DIR;
  let dir;
  let repo;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "combo-steps-"));
    process.env.DATA_DIR = dir;
    vi.resetModules();
    repo = await import("../../src/lib/db/repos/combosRepo.js");
  });
  afterAll(() => {
    try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
    delete global._dbAdapter;
    if (before === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("stores steps and derives the models from the active ones", async () => {
    const steps = [{ model: "os/a", accounts: ["1"] }, { model: "ocg/a", off: true }, { model: "os/a", accounts: ["2"] }];
    const { id } = await repo.createCombo({ name: "one", steps });
    expect(await repo.getComboByName("one")).toMatchObject({ steps, models: ["os/a", "os/a"] });
    await repo.updateCombo(id, { name: "renamed" });
    expect((await repo.getComboById(id)).steps).toEqual(steps);
    await repo.updateCombo(id, { models: ["os/a", "os/b"] });
    expect(await repo.getComboById(id)).toMatchObject({ models: ["os/a", "os/b"], steps: [steps[0], steps[1], { model: "os/b", accounts: ["2"] }] });
  });

  it("reads combos that only have models", async () => {
    const { id } = await repo.createCombo({ name: "two", models: ["cc/x", "cx/y"] });
    expect((await repo.getComboById(id)).steps).toEqual([{ model: "cc/x" }, { model: "cx/y" }]);
  });
});
