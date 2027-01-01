// Combo strategy "spread": agents share the accounts with slots, stay where their
// cache is, and only move when they have to.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ connections: [], combos: {}, aliases: {}, settings: {}, core: null, update: null, breakNodes: false }));
mocks.core = vi.fn();
mocks.update = vi.fn();
mocks.saved = [];
vi.mock("@/lib/db/repos/comboSpreadRepo.js", () => ({
  loadSpreadHomes: async () => JSON.parse(JSON.stringify(mocks.saved)),
  saveSpreadHomes: async (homes) => { mocks.saved = JSON.parse(JSON.stringify(homes)); },
}));
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false, ...mocks.settings }),
  getModelAliases: async () => mocks.aliases,
  getComboByName: async (name) => mocks.combos[name] || null,
  getProviderNodes: async ({ type } = {}) => {
    if (mocks.breakNodes) { mocks.breakNodes = false; throw new Error("db busy"); }
    return !type || type === "openai-compatible" ? [{ id: "openai-compatible-chat-os", prefix: "os" }, { id: "openai-compatible-chat-mal", prefix: "malibu" }] : [];
  },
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

const { activeModels } = await import("../../src/lib/combos/steps.js");
const { handleChat } = await import("../../src/sse/handlers/chat.js");
const { describeSpread, flushSpread, resetSpread } = await import("../../src/sse/services/comboSpread.js");
const { trackPendingRequest } = await import("../../src/lib/db/repos/usageRepo.js");
const { beginSessionRequest, resetLiveSessions } = await import("../../open-sse/services/liveSessions.js");

const OS = "openai-compatible-chat-os", MAL = "openai-compatible-chat-mal", GO = "opencode-go";
const BIG = 300000, MIN = 60000;
const TOOLS = [{ type: "function", function: { name: "read", parameters: { type: "object" } } }];
const account = (id, provider, maxAgents, priority = 1) => ({ id, name: id, provider, priority, isActive: true, authType: "apikey", apiKey: `secret-${id}`, providerSpecificData: { maxAgents } });
const STEPS = [
  { model: "malibu/flash", accounts: ["mal"], maxEffort: "xhigh" },
  { model: "os/deepseek/flash", accounts: ["plan"], maxEffort: "xhigh" },
  { model: "malibu/flash-free", accounts: ["mal"], maxEffort: "xhigh" },
  { model: "ocg/deepseek-flash", accounts: ["go1", "go2"], maxEffort: "xhigh" },
  { model: "os/deepseek/flash", accounts: ["payg"], maxEffort: "xhigh" },
];
const setCombo = (steps, name = "chain") => {
  mocks.combos[name] = { name, steps, models: activeModels(steps) };
  mocks.settings.comboStrategies = { ...mocks.settings.comboStrategies, [name]: { fallbackStrategy: "spread" } };
};

let calls = [], open = [], answers = {}, holdOpen = false, context = BIG;
const finish = (call) => { call.end(); open = open.filter((c) => c !== call); };
const finishAll = () => [...open].forEach(finish);

// Stands in for the upstream call: books the slot and the session like chatCore does.
async function core(options) {
  const { provider, model } = options.modelInfo, id = options.connectionId;
  const call = { id, model, agent: options.body.messages.find((m) => m.role === "user").content, maxEffort: options.maxEffort };
  calls.push(call);
  trackPendingRequest(model, provider, id, true);
  options.onSlotStarted?.();
  const session = beginSessionRequest({ sessionId: options.liveSession?.id, model, provider, connectionId: id, body: options.body });
  let ended = false;
  call.end = (ok = true) => {
    if (ended) return;
    ended = true;
    if (ok) session.usage({ prompt_tokens: context, completion_tokens: 5 });
    session.end({ ok });
    trackPendingRequest(model, provider, id, false);
    options.onSlotReleased?.();
  };
  const bad = answers[`${id}/${model}`] || answers[id];
  if (bad) {
    call.end(false);
    return { success: false, status: bad[0], error: bad[1], response: new Response(JSON.stringify({ error: { message: bad[1] } }), { status: bad[0] }) };
  }
  if (holdOpen) open.push(call); else call.end();
  return { success: true, response: new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { headers: { "content-type": "application/json" } }) };
}
const restart = async () => { await flushSpread(); resetSpread(); resetLiveSessions(); };
const ask = (agent, { tools = TOOLS, model = "chain", bytes = context * 4, turns = 0 } = {}) => handleChat(new Request("http://router/v1/chat/completions", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ model, messages: [{ role: "system", content: "x".repeat(bytes) }, { role: "user", content: agent }, ...Array.from({ length: turns * 2 }, (_, i) => ({ role: i % 2 ? "user" : "assistant", content: `turn ${i}` }))], ...(tools ? { tools } : {}) }),
}));
const agents = (n, from = 1) => Array.from({ length: n }, (_, i) => `agent ${from + i}`);
const count = () => calls.reduce((all, c) => ({ ...all, [c.id]: (all[c.id] || 0) + 1 }), {});
const seatOf = (agent) => calls.filter((c) => c.agent === agent).map((c) => c.id);

beforeEach(() => {
  mocks.core.mockReset().mockImplementation(core);
  mocks.update.mockReset();
  mocks.aliases = {};
  mocks.settings = {};
  mocks.combos = {};
  mocks.breakNodes = false;
  mocks.saved = [];
  mocks.connections = [account("mal", MAL, 5), account("plan", OS, 4), account("payg", OS, undefined, 2), account("go1", GO), account("go2", GO, undefined, 2)];
  for (const c of mocks.connections) delete global._pendingRequests.byAccount[c.id];
  calls = []; open = []; answers = {}; holdOpen = false; context = BIG;
  resetSpread();
  resetLiveSessions();
  setCombo(STEPS);
});
afterEach(() => { finishAll(); vi.useRealTimers(); });

describe("spreading new agents", () => {
  it("shares 8 parallel agents between the two plans", async () => {
    holdOpen = true;
    expect((await Promise.all(agents(8).map((a) => ask(a)))).every((r) => r.status === 200)).toBe(true);
    const n = count();
    expect(n).toEqual({ mal: 4, plan: 4 });
  });

  it("does the same when the agents start one after another and pause between requests", async () => {
    for (const a of agents(8)) await ask(a);
    expect(count()).toEqual({ mal: 4, plan: 4 });
  });

  it("sends the rest to the steps without slots, evenly, and nothing to the reserve", async () => {
    holdOpen = true;
    await Promise.all(agents(13).map((a) => ask(a)));
    expect(count()).toEqual({ mal: 5, plan: 4, go1: 2, go2: 2 });
  });

  it("uses the reserve only when everything else is limited, and leaves it again", async () => {
    answers = { mal: [402, "insufficient_balance"], plan: [402, "insufficient_balance"], go1: [402, "x"], go2: [402, "x"] };
    expect((await ask("a")).status).toBe(200);
    expect(calls.at(-1).id).toBe("payg");
    answers = {};
    await ask("a");
    expect(calls.at(-1).id).not.toBe("payg");
  });

  it("spreads evenly when no account has slots", async () => {
    setCombo([{ model: "ocg/deepseek-flash" }, { model: "os/deepseek/flash", accounts: ["payg"] }]);
    for (const a of agents(6)) await ask(a);
    expect(count()).toEqual({ go1: 2, go2: 2, payg: 2 });
  });

  it("does not let single prompts without tools hold a place", async () => {
    context = 1500;
    for (const a of agents(6)) await ask(a, { tools: null });
    expect(count()).toEqual({ mal: 6 });
    expect((await describeSpread("chain", STEPS)).accounts[0]).toMatchObject({ id: "mal", agents: 0 });
  });

  it("gives the place of a silent agent away after two minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const a of agents(9)) { await ask(a); await ask(a); }
    vi.setSystemTime(Date.now() + 1.5 * MIN);
    await ask("late 1");
    expect(calls.at(-1).id).toBe("go1");
    vi.setSystemTime(Date.now() + 1.5 * MIN);
    await ask("late 2");
    expect(calls.at(-1).id).toBe("mal");
  });

  it("keeps a place only briefly for a conversation that never came back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const a of agents(9)) await ask(a);
    vi.setSystemTime(Date.now() + 40000);
    await ask("next");
    expect(calls.at(-1).id).toBe("mal");
  });

  it("counts requests that come from outside the combo", async () => {
    for (let i = 0; i < 5; i++) trackPendingRequest("flash", MAL, "mal", true);
    await ask("a");
    expect(calls.at(-1).id).toBe("plan");
  });
});

describe("a limit set at the provider", () => {
  const withoutSlots = () => { mocks.connections[0] = account("mal", MAL); };

  it("counts as the slots of its only account, so paid agents move there", async () => {
    withoutSlots();
    mocks.settings = { ...mocks.settings, agentLimits: { [MAL]: { max: 5, models: {} } } };
    for (const a of agents(8)) await ask(a);
    expect(count()).toEqual({ mal: 4, plan: 4 });
    expect((await describeSpread("chain", STEPS)).accounts[0]).toMatchObject({ id: "mal", role: "pool", max: 5 });
  });

  it("does not guess when several accounts share it or the account has its own number", async () => {
    withoutSlots();
    mocks.connections.push(account("mal2", MAL));
    mocks.settings = { ...mocks.settings, agentLimits: { [MAL]: { max: 5, models: {} } } };
    expect((await describeSpread("chain", STEPS)).accounts.find((a) => a.id === "mal").max).toBeNull();
    mocks.connections = mocks.connections.filter((c) => c.id !== "mal2").map((c) => (c.id === "mal" ? account("mal", MAL, 3) : c));
    expect((await describeSpread("chain", STEPS)).accounts.find((a) => a.id === "mal").max).toBe(3);
  });
});

describe("staying in place", () => {
  it("keeps an agent on its account although others have more room", async () => {
    await ask("a"); await ask("b");
    expect([seatOf("a")[0], seatOf("b")[0]]).toEqual(["mal", "plan"]);
    for (let i = 0; i < 5; i++) await ask("b");
    expect(new Set(seatOf("b"))).toEqual(new Set(["plan"]));
  });

  it("waits for its own slot instead of reading the history again elsewhere", async () => {
    await ask("a");
    for (let i = 0; i < 5; i++) trackPendingRequest("flash", MAL, "mal", true);
    setTimeout(() => trackPendingRequest("flash", MAL, "mal", false), 600);
    expect((await ask("a")).status).toBe(200);
    expect(seatOf("a")).toEqual(["mal", "mal"]);
  });

  it("moves when the account stays full for five seconds, and then stays there", async () => {
    await ask("a");
    for (let i = 0; i < 5; i++) trackPendingRequest("flash", MAL, "mal", true);
    const startedAt = Date.now();
    await ask("a");
    expect(Date.now() - startedAt).toBeGreaterThan(3500);
    expect(Date.now() - startedAt).toBeLessThan(6500);
    for (let i = 0; i < 5; i++) trackPendingRequest("flash", MAL, "mal", false);
    await ask("a");
    expect(seatOf("a")).toEqual(["mal", "plan", "plan"]);
  }, 15000);

  it("lets a small conversation take any free slot at once", async () => {
    context = 3000;
    await ask("a");
    for (let i = 0; i < 5; i++) trackPendingRequest("flash", MAL, "mal", true);
    const startedAt = Date.now();
    await ask("a");
    expect(seatOf("a")).toEqual(["mal", "plan"]);
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it("retries at home when the provider still counts the slot that was just freed", async () => {
    await ask("a");
    answers = { mal: [429, "plan_slots_busy"] };
    setTimeout(() => { answers = {}; }, 400);
    expect((await ask("a")).status).toBe(200);
    expect(new Set(seatOf("a"))).toEqual(new Set(["mal"]));
  });

  it("moves away from a limited account and does not jump back", async () => {
    await ask("a");
    mocks.connections[0].modelLock_flash = new Date(Date.now() + 10 * MIN).toISOString();
    await ask("a");
    delete mocks.connections[0].modelLock_flash;
    await ask("a");
    expect(seatOf("a")).toEqual(["mal", "plan", "plan"]);
  });

  it("splits agents that leave a broken account at the same moment", async () => {
    for (const a of agents(8)) await ask(a);
    const onPlan = agents(8).filter((a) => seatOf(a)[0] === "plan");
    answers = { plan: [402, "insufficient_credits"] };
    mocks.connections = mocks.connections.filter((c) => c.id !== "mal");
    calls = [];
    holdOpen = true;
    await Promise.all(onPlan.map((a) => ask(a)));
    expect(onPlan.map((a) => seatOf(a).at(-1)).sort()).toEqual(["go1", "go1", "go2", "go2"]);
  });

  it("sits out a limit that ends within seconds", async () => {
    await ask("a");
    mocks.connections[0].modelLock_flash = new Date(Date.now() + 1200).toISOString();
    await ask("a");
    expect(seatOf("a")).toEqual(["mal", "mal"]);
  });

  it("stays on its account when the model of the step is renamed", async () => {
    await ask("a"); await ask("b");
    setCombo(STEPS.map((step) => (step.accounts[0] === "plan" ? { ...step, model: "os/deepseek/flash-new" } : step)));
    await ask("b");
    expect(seatOf("b")).toEqual(["plan", "plan"]);
  });

  it("knows the occupied places right after a restart, before the agents report back", async () => {
    for (const a of agents(9)) { await ask(a); await ask(a); }
    await restart();
    await ask("new 1"); await ask("new 2");
    expect([seatOf("new 1")[0], seatOf("new 2")[0]].every((id) => id.startsWith("go"))).toBe(true);
    for (const a of agents(9)) { await ask(a); expect(new Set(seatOf(a)).size).toBe(1); }
  });

  it("finds its account again after a restart", async () => {
    await ask("a"); await ask("b");
    await restart();
    await ask("b");
    expect(seatOf("b")).toEqual(["plan", "plan"]);
    expect(JSON.stringify(mocks.saved)).not.toMatch(/secret|"content"/);
  });

  it("uses the stored session for conversations that were running before the first start", async () => {
    setCombo(STEPS, "other");
    mocks.settings.comboStrategies = {};
    await ask("old", { turns: 5 });
    mocks.connections[0].modelLock_flash = new Date(Date.now() + MIN).toISOString();
    await ask("old", { turns: 6 });
    delete mocks.connections[0].modelLock_flash;
    expect(seatOf("old")).toEqual(["mal", "plan"]);
    setCombo(STEPS);
    await ask("old", { turns: 7 });
    expect(seatOf("old").at(-1)).toBe("plan");
  });
});

describe("side requests of a running agent", () => {
  it("stay with its cache although every place is taken, as long as a slot is free", async () => {
    await ask("main", { turns: 10 });
    for (const a of agents(8)) await ask(a);
    holdOpen = true;
    await Promise.all([ask("main", { turns: 11 }), ask("main", { turns: 11 })]);
    expect(new Set(seatOf("main"))).toEqual(new Set(["mal"]));
  });

  it("are spread like any other agent when there is no cache worth keeping", async () => {
    context = 2000;
    holdOpen = true;
    await Promise.all(Array.from({ length: 6 }, () => ask("same short prompt")));
    expect(count()).toEqual({ mal: 3, plan: 3 });
  });
});

describe("size of a conversation", () => {
  it("does not count the raw data of images", async () => {
    const { agentFingerprint } = await import("../../open-sse/services/liveSessions.js");
    const data = "A".repeat(5_000_000);
    const size = (content) => agentFingerprint({ messages: [{ role: "user", content: "look" }, { role: "user", content }] }).chars;
    expect(size([{ type: "image", source: { type: "base64", data } }])).toBeLessThan(10000);
    expect(size([{ type: "image_url", image_url: { url: `data:image/png;base64,${data}` } }])).toBeLessThan(10000);
    expect(size([{ type: "tool_result", content: [{ type: "image", source: { data } }, { type: "text", text: "x".repeat(40000) }] }])).toBeGreaterThan(40000);
    expect(size([{ type: "tool_result", content: [{ type: "image", source: { data } }, { type: "text", text: "x".repeat(40000) }] }])).toBeLessThan(60000);
  });
});

describe("agents of one client session", () => {
  const RULES = "Project rules that every subagent gets first. ".repeat(200);

  it("tells subagents with the same long beginning apart", async () => {
    expect(RULES.length).toBeGreaterThan(8000);
    const team = agents(8).map((a) => RULES + a);
    for (const a of team) await ask(a);
    expect(count()).toEqual({ mal: 4, plan: 4 });
    for (let i = 0; i < 3; i++) for (const a of team) await ask(a, { turns: i + 1 });
    for (const a of team) expect(new Set(seatOf(a)).size).toBe(1);
  });

  it("gives parallel forks of one conversation their own home and finds them again", async () => {
    await ask("task", { turns: 10 });
    holdOpen = true;
    await Promise.all([ask("task", { turns: 11 }), ask("task", { turns: 11 }), ask("task", { turns: 11 })]);
    finishAll();
    const view = await describeSpread("chain", STEPS);
    expect(view.agents).toHaveLength(3);
    expect(new Set(view.agents.map((a) => a.account))).toEqual(new Set(["mal"]));
    await Promise.all([ask("task", { turns: 12 }), ask("task", { turns: 13 }), ask("task", { turns: 14 })]);
    finishAll();
    expect((await describeSpread("chain", STEPS)).agents).toHaveLength(3);
  });
});

describe("pay as you go right behind the plans", () => {
  const CHAIN = [
    { model: "malibu/flash", accounts: ["mal"] },
    { model: "os/deepseek/flash", accounts: ["plan"] },
    { model: "os/deepseek/flash", accounts: ["payg"] },
    { model: "malibu/flash-free", accounts: ["mal"] },
    { model: "ocg/subq-savant", accounts: ["go1", "go2"] },
    { model: "ocg/deepseek-flash", accounts: ["go1", "go2"] },
  ];

  it("takes over next, and the steps behind it only when it fails", async () => {
    setCombo(CHAIN);
    for (const a of agents(12)) await ask(a);
    expect(count()).toEqual({ mal: 5, plan: 4, payg: 3 });
    answers = { payg: [402, "insufficient_credits"] };
    await ask("agent 13");
    expect(calls.at(-1)).toMatchObject({ model: "subq-savant" });
  });

  it("hands an agent back to a plan when a place is free, but not away from a flat account", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    setCombo(CHAIN);
    for (const a of agents(10)) await ask(a);
    expect(seatOf("agent 10")).toEqual(["payg"]);
    answers = { payg: [402, "insufficient_credits"] };
    await ask("agent 11");
    answers = {};
    const flat = seatOf("agent 11").at(-1);
    expect(flat).toMatch(/^go/);
    await ask("agent 10"); await ask("agent 11");
    vi.setSystemTime(Date.now() + 20000);
    await ask("agent 10"); await ask("agent 11");
    vi.setSystemTime(Date.now() + 20000);
    await ask("agent 10"); await ask("agent 11");
    expect(["mal", "plan"]).toContain(seatOf("agent 10").at(-1));
    expect(seatOf("agent 11").at(-1)).toBe(flat);
  });
});

describe("a slow plan behind faster steps", () => {
  const CHAIN = [
    { model: "malibu/flash", accounts: ["mal"] },
    { model: "ocg/deepseek-flash", accounts: ["go1", "go2"] },
    { model: "os/deepseek/flash", accounts: ["plan"] },
    { model: "os/deepseek/flash", accounts: ["payg"] },
    { model: "ocg/subq-savant", accounts: ["go1", "go2"] },
  ];
  const last = (agent) => seatOf(agent).at(-1);
  const limitGo = () => { answers = { go1: [429, "usage limit reached"], go2: [429, "usage limit reached"] }; };

  it("gets no agent while the steps before it have room", async () => {
    setCombo(CHAIN);
    for (const a of agents(11)) await ask(a);
    expect(count()).toEqual({ mal: 5, go1: 3, go2: 3 });
  });

  it("takes over when they are limited, up to its slots, then pay as you go", async () => {
    setCombo(CHAIN);
    for (const a of agents(5)) await ask(a);
    limitGo();
    for (const a of agents(6, 6)) await ask(a);
    expect(agents(6, 6).map(last)).toEqual(["plan", "plan", "plan", "plan", "payg", "payg"]);
  });

  it("keeps its agents when the faster steps work again, new agents go there", async () => {
    setCombo(CHAIN);
    for (const a of agents(5)) await ask(a);
    limitGo();
    await ask("agent 6");
    answers = {};
    await ask("agent 6");
    expect(last("agent 6")).toBe("plan");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * MIN);
    for (const a of agents(5)) await ask(a);
    await ask("agent 7");
    expect(last("agent 7")).toMatch(/^go/);
  });

  it("takes an agent back from pay as you go once a place is free, and not before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    setCombo(CHAIN);
    for (const a of agents(5)) await ask(a);
    limitGo();
    for (const a of agents(5, 6)) await ask(a);
    expect(last("agent 10")).toBe("payg");
    await ask("agent 10");
    expect(last("agent 10")).toBe("payg");
    for (let i = 0; i < 2; i++) {
      vi.setSystemTime(Date.now() + 20000);
      for (const a of [...agents(5), "agent 10"]) await ask(a);
    }
    expect(last("agent 10")).toBe("plan");
  });

  it("shows the plan as overflow with its slots", async () => {
    setCombo(CHAIN);
    await ask("a");
    const view = await describeSpread("chain", CHAIN);
    expect(view.accounts.map((a) => [a.id, a.role, a.max])).toEqual([["mal", "pool", 5], ["go1", "next", null], ["go2", "next", null], ["plan", "next", 4], ["payg", "next", null]]);
  });
});

describe("several models on one account", () => {
  const TWO = [
    { model: "malibu/flash", accounts: ["mal"] },
    { model: "ocg/subq-savant", accounts: ["go1"] },
    { model: "ocg/deepseek-flash", accounts: ["go1"] },
    { model: "os/deepseek/flash", accounts: ["payg"] },
  ];

  it("takes the steps behind the plans in chain order", async () => {
    setCombo(TWO);
    for (const a of agents(6)) await ask(a);
    expect(calls.at(-1)).toMatchObject({ id: "go1", model: "subq-savant" });
  });

  it("returns to the model it had after a restart, not to the first step of that account", async () => {
    setCombo(TWO);
    answers = { mal: [402, "x"], "go1/subq-savant": [402, "x"] };
    await ask("a");
    expect(calls.at(-1)).toMatchObject({ id: "go1", model: "deepseek-flash" });
    answers = {};
    await restart();
    await ask("a");
    expect(calls.at(-1)).toMatchObject({ id: "go1", model: "deepseek-flash" });
  });
});

describe("learning", () => {
  it("skips a step that refused the size of a conversation", async () => {
    setCombo([{ model: "malibu/flash-free", accounts: ["mal"] }, { model: "ocg/deepseek-flash", accounts: ["go1"] }]);
    answers = { mal: [400, "This model's maximum context length is 131072 tokens."] };
    await ask("a", { bytes: BIG * 4 });
    expect(seatOf("a")).toEqual(["mal", "go1"]);
    await ask("b", { bytes: BIG * 4 });
    expect(seatOf("b")).toEqual(["go1"]);
    answers = {};
    await ask("small", { bytes: 4000 });
    expect(seatOf("small")).toEqual(["mal"]);
  });

  it("does not mistake a sudden jump in size for a low limit", async () => {
    setCombo([{ model: "malibu/flash-free", accounts: ["mal"] }, { model: "ocg/deepseek-flash", accounts: ["go1"] }]);
    context = 50000;
    await ask("grows", { bytes: 200000 });
    answers = { mal: [400, "This model's maximum context length is 131072 tokens."] };
    await ask("grows", { bytes: 800000 });
    answers = {};
    await ask("other", { bytes: 320000 });
    expect(seatOf("other")).toEqual(["mal"]);
  });

  it("stops offering an account without credit to new agents", async () => {
    answers = { mal: [402, "insufficient_balance"] };
    for (const a of agents(4)) await ask(a);
    calls = [];
    for (const a of agents(3, 20)) await ask(a);
    expect(count().mal).toBeUndefined();
  });

  it("does not tell the client its context is too long when another step only failed", async () => {
    setCombo([{ model: "malibu/flash-free", accounts: ["mal"] }, { model: "ocg/deepseek-flash", accounts: ["go1"] }]);
    answers = { mal: [400, "maximum context length is 131072 tokens"], go1: [402, "insufficient_credits"] };
    expect((await ask("a", { bytes: BIG * 4 })).status).not.toBe(400);
  });

  it("still reports the size when no step can take the conversation", async () => {
    setCombo([{ model: "malibu/flash", accounts: ["mal"] }, { model: "ocg/deepseek-flash", accounts: ["go1"] }]);
    answers = { mal: [400, "prompt is too long"], go1: [400, "prompt is too long"] };
    expect((await ask("a", { bytes: BIG * 4 })).status).toBe(400);
  });

  it("gives a failing account no new agents", async () => {
    answers = { mal: [500, "upstream broke"] };
    for (const a of agents(4)) await ask(a);
    answers = {};
    calls = [];
    for (const a of agents(4, 10)) await ask(a);
    expect(count().mal).toBeUndefined();
    expect((await describeSpread("chain", STEPS)).accounts[0].state).toBe("failing");
  });
});

describe("the rest of the combo contract", () => {
  it("keeps the effort limit of every step", async () => {
    await ask("a");
    expect(calls[0].maxEffort).toBe("xhigh");
  });

  it("queues on a full plan when everything else failed", async () => {
    setCombo([{ model: "os/deepseek/flash", accounts: ["plan"] }, { model: "ocg/deepseek-flash", accounts: ["go1"] }]);
    for (let i = 0; i < 4; i++) trackPendingRequest("deepseek/flash", OS, "plan", true);
    answers = { go1: [402, "insufficient_credits"] };
    expect((await ask("a")).status).toBe(200);
    expect(calls.at(-1).id).toBe("plan");
  });

  it("falls back to the chain order when the plan cannot be made", async () => {
    mocks.breakNodes = true;
    expect((await ask("a")).status).toBe(200);
    expect(calls[0].id).toBe("mal");
  });

  it("leaves a rewrite rule alone when the step has no chosen accounts", async () => {
    mocks.aliases = { "ocg/deepseek-flash": "os/deepseek/flash" };
    setCombo([{ model: "ocg/deepseek-flash" }]);
    expect((await ask("a")).status).toBe(200);
    expect(["plan", "payg"]).toContain(calls[0].id);
  });

  it("works for a spread combo inside another combo", async () => {
    mocks.combos.outer = { name: "outer", steps: [{ model: "chain" }], models: ["chain"] };
    for (const a of agents(4)) await ask(a, { model: "outer" });
    expect(count()).toEqual({ mal: 2, plan: 2 });
  });

  it("shows accounts and agents without any secret", async () => {
    holdOpen = true;
    await ask("a");
    finishAll();
    const view = await describeSpread("chain", STEPS);
    expect(view.accounts.map((a) => [a.id, a.role, a.agents, a.max])).toEqual([["mal", "pool", 1, 5], ["plan", "pool", 0, 4], ["go1", "next", 0, null], ["go2", "next", 0, null], ["payg", "reserve", 0, null]]);
    expect(view.agents).toHaveLength(1);
    expect(view.agents[0]).toMatchObject({ account: "mal", running: 0, holds: true, moves: 0 });
    expect(Math.abs(view.agents[0].contextTokens - BIG)).toBeLessThan(500);
    expect(JSON.stringify(view)).not.toMatch(/secret|agent 1|"a"/);
  });
});
