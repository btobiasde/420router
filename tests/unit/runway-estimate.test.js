// How long a limit lasts: cost since the window began tells what one percent is
// worth, the cost of the last hours how fast it goes.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rows: [], all: null, fetch: null }));
vi.mock("@/lib/db/driver.js", () => ({ getAdapter: async () => ({ get: () => undefined, all: (...args) => mocks.all(...args) }) }));
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: (...args) => mocks.fetch(...args) }));

const { creditRunway, readWindow, windowRunway, withRunways } = await import("../../src/lib/runway.js");
const { getCompatibleUsage, reportsUsage } = await import("../../open-sse/services/usage/compatible.js");
const { DefaultExecutor } = await import("../../open-sse/executors/default.js");
const { providerRunway } = await import("../../src/shared/utils/runway.js");

const HOUR = 3600000, DAY = 24 * HOUR;
const NOW = Date.parse("2027-01-01T06:00:00Z");
const at = (ms) => new Date(ms).toISOString();
const spend = (perHour) => (fromMs) => ((NOW - fromMs) / HOUR) * perHour;
const week = (usedPercent, resetInDays, over = {}) => ({ usedPercent, resetMs: NOW + resetInDays * DAY, windowMs: 7 * DAY, scope: "", ...over });

beforeEach(() => {
  mocks.rows = [];
  mocks.all = vi.fn(() => mocks.rows);
  mocks.fetch = vi.fn();
});

describe("windows of the providers", () => {
  it("reads length and scope from name, seconds and reset", () => {
    const reset = "2027-01-20T19:48:02.000Z";
    expect(readWindow("Monthly", { used: 87, total: 100, resetAt: reset })).toMatchObject({ usedPercent: 87, windowMs: 31 * DAY, scope: "" });
    expect(readWindow("Monthly", { used: 1, total: 100, resetAt: "2027-03-31T00:00:00Z" }).windowMs).toBe(31 * DAY);
    expect(readWindow("Rolling", { used: 35, total: 100, resetAt: reset }).windowMs).toBe(5 * HOUR);
    expect(readWindow("session", { used: 72, total: 100, resetAt: reset, windowSeconds: 604800 }).windowMs).toBe(7 * DAY);
    expect(readWindow("weekly fable (7d)", { used: 4, total: 100, resetAt: reset })).toMatchObject({ windowMs: 7 * DAY, scope: "fable" });
    expect(readWindow("weekly (7d)", { used: 10, total: 100, resetAt: reset }).scope).toBe("");
  });

  it("leaves out what it cannot estimate", () => {
    const reset = at(NOW + DAY);
    for (const quota of [null, { used: 1, total: 5, emptyMessage: "Live" }, { unlimited: true, resetAt: reset }, { used: 1, total: 100, resetAt: null }]) expect(readWindow("weekly", quota)).toBeNull();
    expect(readWindow("review_weekly", { used: 1, total: 100, resetAt: reset })).toBeNull();
    expect(readWindow("Something", { used: 1, total: 100, resetAt: reset })).toBeNull();
  });
});

describe("pace of a window", () => {
  it("says when a budget ends before its reset", () => {
    // Day 4 of 7: 96 h at 0.25 $ make 24 $ for 80%, so 20% are 6 $ or 24 h.
    const runway = windowRunway(week(80, 3), spend(0.25), { now: NOW });
    expect(runway).toMatchObject({ state: "ends", left: 6, perHour: 0.25, hours: 24, endsAt: at(NOW + DAY), long: true, scoped: false });
  });

  it("says that it lasts when the reset comes first", () => {
    expect(windowRunway(week(20, 3), spend(0.25), { now: NOW })).toMatchObject({ state: "lasts", hours: null, endsAt: null });
  });

  it("follows the last day of a budget and the last hour of a session", () => {
    const busyToday = (fromMs) => (fromMs >= NOW - DAY ? ((NOW - fromMs) / HOUR) * 2 : 48 + 12);
    expect(windowRunway(week(60, 3), busyToday, { now: NOW })).toMatchObject({ perHour: 2, hours: 20 });
    const session = { usedPercent: 50, resetMs: NOW + 2 * HOUR, windowMs: 5 * HOUR, scope: "" };
    const calls = [];
    windowRunway(session, (fromMs) => { calls.push((NOW - fromMs) / HOUR); return 1; }, { now: NOW });
    expect(calls).toEqual([3, 1]);
  });

  it("knows an unused, a used up and a capped account", () => {
    const quiet = (fromMs) => (fromMs >= NOW - DAY ? 0 : 10);
    expect(windowRunway(week(40, 3), quiet, { now: NOW })).toMatchObject({ state: "idle", perHour: 0, left: 15 });
    expect(windowRunway(week(100, 3), spend(1), { now: NOW })).toMatchObject({ state: "spent", hours: 0, left: 0 });
    expect(windowRunway(week(80, 3), spend(0.25), { now: NOW, stopPercent: 80 })).toMatchObject({ state: "spent" });
    expect(windowRunway(week(40, 3), spend(1), { now: NOW, stopPercent: 50 }).hours).toBeCloseTo(24);
    expect(windowRunway(week(40, 0), spend(1), { now: NOW })).toBeNull();
  });

  it("does not trust a rounded percentage near zero", () => {
    expect(windowRunway(week(0, 6), spend(1), { now: NOW })).toMatchObject({ state: "lasts", left: 100 * (24 / 0.5) });
  });

  it("uses the average when nothing went through the router", () => {
    expect(windowRunway(week(96, 3), () => 0, { now: NOW })).toMatchObject({ state: "ends", perHour: 1, hours: 4 });
  });

  it("does not count the time before the window began, the account may have been blocked", () => {
    // Reset 6 h ago, 72% used since, nothing in the 18 h before.
    const started = NOW - 6 * HOUR;
    const cost = (fromMs) => ((NOW - Math.max(fromMs, started)) / HOUR) * 240;
    const fresh = windowRunway({ usedPercent: 72, resetMs: started + 7 * DAY, windowMs: 7 * DAY, scope: "" }, cost, { now: NOW });
    expect(fresh.perHour).toBe(240);
    expect(fresh.hours).toBeCloseTo((28 * 6) / 72);
  });

  it("reads an account that is 20 minutes old from those 20 minutes", () => {
    const since = NOW - HOUR / 3;
    const cost = (fromMs) => ((NOW - Math.max(fromMs, since)) / HOUR) * 6;
    expect(windowRunway({ usedPercent: 10, resetMs: since + 7 * DAY, windowMs: 7 * DAY, scope: "" }, cost, { now: NOW, sinceMs: since }).hours).toBeCloseTo(3);
  });

  it("measures a new account only since it exists", () => {
    const since = NOW - 2 * HOUR;
    const cost = (fromMs) => ((NOW - Math.max(fromMs, since)) / HOUR) * 3;
    expect(windowRunway(week(50, 6.9), cost, { now: NOW, sinceMs: since })).toMatchObject({ perHour: 3, hours: 2 });
  });
});

describe("balances", () => {
  const balance = { isCreditBalance: true, total: 6, currency: "USD" };
  it("prefers the pace the provider reports", () => {
    expect(creditRunway({ ...balance, spent24h: 0.48 }, spend(9), { now: NOW })).toMatchObject({ state: "ends", hours: 300, basis: "provider", resetAt: null, credit: { amount: 6, currency: "USD" } });
    expect(creditRunway({ ...balance, spent24h: 0 }, spend(9), { now: NOW })).toMatchObject({ state: "idle" });
  });
  it("uses router cost otherwise, but never across currencies", () => {
    expect(creditRunway(balance, spend(0.5), { now: NOW })).toMatchObject({ hours: 12, basis: "router" });
    expect(creditRunway({ ...balance, currency: "CNY" }, spend(0.5), { now: NOW })).toBeNull();
    expect(creditRunway({ ...balance, total: 0 }, spend(0.5), { now: NOW })).toMatchObject({ state: "spent", hours: 0 });
  });
});

describe("usage of an account", () => {
  const bucket = (ms) => `${at(ms).slice(0, 15)}0`;
  it("adds a runway to every limit and counts a model limit by its model", async () => {
    mocks.rows = [{ bucket: bucket(NOW - 2 * HOUR), model: "claude-fable-5-2", cost: 24 }, { bucket: bucket(NOW - 3 * HOUR), model: "claude-opus-5-6", cost: 24 }];
    const resetAt = at(NOW + 6 * DAY);
    const usage = { quotas: { "weekly (7d)": { used: 50, total: 100, resetAt }, agents: { used: 1, total: 5, emptyMessage: "Live" } }, limits: [{ kind: "weekly_all", percent: 50, resetsAt: resetAt }, { kind: "weekly_scoped", percent: 50, resetsAt: resetAt, model: { name: "Fable" } }, { kind: "other" }] };
    const out = await withRunways({ id: "c1", provider: "claude", createdAt: at(NOW - 90 * DAY) }, usage, NOW);
    expect(out.quotas["weekly (7d)"].runway).toMatchObject({ state: "ends", left: 48, perHour: 2, hours: 24 });
    expect(out.quotas.agents.runway).toBeNull();
    expect(out.limits.map((l) => l.runway && [l.runway.left, l.runway.scoped])).toEqual([[48, false], [24, true], null]);
    expect(mocks.all).toHaveBeenCalledOnce();
    expect(mocks.all.mock.calls[0][1]).toContain("c1");
    expect(usage.quotas["weekly (7d)"].runway).toBeUndefined();
  });

  it("leaves usage alone without limits or when the database fails", async () => {
    const usage = { quotas: { agents: { used: 1, total: 5, emptyMessage: "Live" } } };
    expect(await withRunways({ id: "c1", provider: "x" }, usage, NOW)).toBe(usage);
    mocks.all = () => { throw new Error("locked"); };
    const weekly = { quotas: { Weekly: { used: 5, total: 100, resetAt: at(NOW + DAY) } } };
    expect(await withRunways({ id: "c1", provider: "x" }, weekly, NOW)).toBe(weekly);
  });

  it("adds the accounts of a provider up", async () => {
    mocks.rows = [{ bucket: bucket(NOW - HOUR), model: "m", cost: 24 }];
    const one = async (used) => ({ runways: Object.values((await withRunways({ id: "c", provider: "opencode-go" }, { quotas: { Weekly: { used, total: 100, resetAt: at(NOW + 5 * DAY) } } }, NOW)).quotas).map((q) => q.runway) });
    expect(providerRunway([await one(80), await one(60)], NOW)).toMatchObject({ state: "ends", hours: (6 + 16) / 2, tracked: 2 });
  });
});

describe("OpenScale balance", () => {
  const payg = { provider: "openai-compatible-chat-1", apiKey: "k", providerSpecificData: { baseUrl: "https://api.openscale.so/v1", nodeName: "OpenScale" } };
  const answer = (status, body) => mocks.fetch.mockResolvedValue({ ok: status === 200, status, json: async () => body });

  it("is read for pay-as-you-go keys only", () => {
    expect(reportsUsage(payg)).toBe(true);
    expect(reportsUsage({ ...payg, providerSpecificData: { ...payg.providerSpecificData, maxAgents: 4 } })).toBe(false);
    expect(reportsUsage({ ...payg, providerSpecificData: { baseUrl: "https://api.openscale.so.evil.test/v1" } })).toBe(false);
    expect(reportsUsage({ ...payg, providerSpecificData: { baseUrl: "nonsense" } })).toBe(false);
    expect(reportsUsage({ ...payg, provider: "openai" })).toBe(false);
  });

  it("turns micro dollars into a balance with its pace", async () => {
    answer(200, { balanceUusd: 6311998, spent24hUusd: 432300, runwayHours: 350.4, planCovered: false });
    expect(await getCompatibleUsage(payg)).toEqual({ quotas: { balance: { name: "Balance", used: 0, total: 6.311998, remainingPercentage: 100, resetAt: null, isCreditBalance: true, currency: "USD", spent24h: 0.4323 } } });
    expect(mocks.fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer k");
  });

  it("reports a refused key and a strange answer as a message", async () => {
    answer(401, {});
    expect(await getCompatibleUsage(payg)).toMatchObject({ message: expect.stringContaining("did not accept") });
    answer(200, { nope: 1 });
    expect(await getCompatibleUsage(payg)).toMatchObject({ message: expect.stringContaining("no balance") });
  });
});

describe("DeepRelay plan", () => {
  const plus = { provider: "openai-compatible-chat-2", apiKey: "k", providerSpecificData: { baseUrl: "https://api.deeprelay.ai/v1", nodeName: "DeepRelay", maxAgents: 4 } };
  const quota = { input_tokens_monthly: 2.5e9, output_tokens_monthly: 2.5e8, weekly_input_tokens: 6.25e8, weekly_output_tokens: 6.25e7, max_usage_micro_cents: 5e10, searches_monthly: 500 };
  const usage = { period_start: "2027-01-01T06:59:00Z", period_end: "2027-02-01T06:59:00Z", week_start: "2027-01-01T06:59:00Z", week_resets_at: "2027-01-08T06:59:00Z", weighted_input_tokens: 5e8, weighted_output_tokens: 5e6, weekly_weighted_input_tokens: 5e8, weekly_weighted_output_tokens: 5e6, cost_micro_cents: 3.1e9, searches: 2 };
  const answers = (subscription, balance = { status: 200, body: { balance_cents: 0 } }) => mocks.fetch.mockImplementation(async (url) => {
    const { status = 200, body } = url.endsWith("/subscription") ? subscription : balance;
    return { ok: status === 200, status, json: async () => body };
  });

  it("shows the same numbers as the billing page", async () => {
    answers({ body: { subscribed: true, status: "active", plan: { name: "Plus" }, quota, usage } });
    const { plan, quotas } = await getCompatibleUsage(plus);
    expect(reportsUsage(plus)).toBe(true);
    expect(plan).toBe("DeepRelay Plus");
    expect(Object.entries(quotas).map(([name, q]) => [name, q.used, q.total, q.unit, Math.round(q.remainingPercentage)])).toEqual([
      ["Weekly input", 500, 625, "M tokens", 20], ["Weekly output", 5, 62.5, "M tokens", 92],
      ["Monthly input", 500, 2500, "M tokens", 80], ["Monthly output", 5, 250, "M tokens", 98],
      ["Usage backstop", 31, 500, "USD", 94], ["Web searches", 2, 500, undefined, 100],
    ]);
    expect(quotas["Weekly input"]).toMatchObject({ windowSeconds: 7 * 86400, resetAt: "2027-01-08T06:59:00.000Z" });
  });

  it("estimates each cap and ignores the overflow balance", async () => {
    const now = Date.parse("2027-01-01T16:59:00Z");
    answers({ body: { subscribed: true, plan: { name: "Plus" }, quota, usage } }, { body: { balance_cents: 250 } });
    mocks.rows = [{ bucket: "2027-01-01T08:00", model: "m", cost: 40 }];
    const { quotas } = await withRunways({ id: "c", provider: plus.provider }, await getCompatibleUsage(plus), now);
    expect(quotas["Weekly input"].runway).toMatchObject({ state: "ends", long: true });
    expect(quotas["Weekly input"].runway.hours).toBeCloseTo(2.5);
    expect(quotas["Weekly output"].runway.state).toBe("ends");
    expect(quotas["Web searches"].runway).toBeNull();
    expect(quotas.balance).toMatchObject({ total: 2.5, overflow: true, runway: null });
  });

  it("does not read missing numbers as nothing used", async () => {
    answers({ body: { subscribed: true, plan: { name: "Plus" }, quota } });
    expect(await getCompatibleUsage(plus)).toMatchObject({ quotas: {}, message: expect.stringContaining("could not read") });
  });

  it("pauses the whole account until the plan is free again", () => {
    const executor = new DefaultExecutor(plus.provider);
    const refuse = (error, headers = {}, status = 429) => executor.parseError(new Response(null, { status, headers }), JSON.stringify({ error }));
    const code = "subscription_quota_exhausted", freesAt = "2027-01-08T06:59:33Z", month = "2027-02-01T06:59:27Z";
    expect(refuse({ code, param: "weekly_input_tokens", quota_frees_at: freesAt, message: "x" })).toMatchObject({ resetsAtMs: Date.parse(freesAt), lockScope: "account" });
    expect(refuse({ code, param: "monthly_input_tokens" }, { "x-deeprelay-quota-reset": month }).resetsAtMs).toBe(Date.parse(month));
    for (const other of [refuse({ code, param: "input_overshoot", quota_frees_at: freesAt }), refuse({ code: "rate_limit_exceeded" }), refuse({ code: "insufficient_balance" }, {}, 402)]) expect(other.resetsAtMs).toBeUndefined();
    expect(executor.parseError(new Response(null, { status: 429 }), "not json").resetsAtMs).toBeUndefined();
  });

  it("shows the balance alone without a plan and names a missing permission", async () => {
    answers({ body: { subscribed: false, plan: { name: "Base" }, quota } }, { body: { balance_cents: 1234 } });
    expect(await getCompatibleUsage(plus)).toEqual({ quotas: { balance: { name: "Balance", used: 0, total: 12.34, remainingPercentage: 100, resetAt: null, isCreditBalance: true, currency: "USD" } } });
    answers({ status: 403 });
    expect((await getCompatibleUsage(plus)).message).toContain("billing:read");
  });
});
