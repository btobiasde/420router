// States and rows of the Limits page: what counts as used up, which limit decides, odd provider data.
import { describe, expect, it } from "vitest";
import { buildAccount, buildProvider, listLines, overallStatus, sortProviders } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/limitsModel.js";
import { parseQuotaData } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js";

const HOUR = 3600000;
const now = Date.now();
const at = (hours) => new Date(now + hours * HOUR).toISOString();
const runway = (over) => ({ state: "ends", hours: 10, endsAt: at(10), left: 10, perHour: 1, resetAt: at(100), long: true, scoped: false, credit: null, ...over });
const spent = (hours, long = true) => runway({ state: "spent", hours: 0, endsAt: null, left: 0, perHour: 0, resetAt: at(hours), long });
const limit = (used, run, over) => ({ used, total: 100, resetAt: run?.resetAt || at(100), runway: run || null, ...over });
const agents = (used, total) => ({ name: "Agents", used, total, emptyMessage: "Live" });
const balance = (total, run = null) => ({ name: "Balance", used: 0, total, isCreditBalance: true, currency: "USD", runway: run });

let id = 0;
function account(provider, raw, over = {}) {
  const entry = raw && { quotas: parseQuotaData(provider, raw), raw, plan: raw.plan || null, message: raw.message || null };
  return buildAccount({ id: `c${++id}`, provider, name: over.name || `acc ${id}` }, { entry, quotas: over.quotas || entry?.quotas, hidden: over.hidden, loading: over.loading, error: over.error }, now);
}
const provider = (name, ...accounts) => buildProvider({ provider: name, label: name, accounts }, now);

describe("used up", () => {
  const session = () => account("codex", { quotas: { session: limit(100, spent(2, false), { windowSeconds: 18000 }), weekly: limit(31, runway(), { windowSeconds: 604800 }) } });
  const week = () => account("codex", { quotas: { session: limit(100, spent(150), { windowSeconds: 604800 }) } });

  it("says used up when no account can answer and returns with the first one", () => {
    const item = provider("codex", session(), week());
    expect(item).toMatchObject({ state: "spent", tone: "danger", status: "Used up" });
    expect(Date.parse(item.backAt)).toBe(Date.parse(at(2)));
    expect(item.detail).toMatch(/^back /);
  });
  it("waits for every used up limit of an account", () => {
    const both = account("codex", { quotas: { session: limit(100, spent(2, false)), weekly: limit(100, spent(50)) } });
    expect(Date.parse(both.backAt)).toBe(Date.parse(at(50)));
  });
  it("stays usable while one account is left", () => {
    const item = provider("codex", week(), account("codex", { quotas: { weekly: limit(20, runway()) } }));
    expect(item.state).toBe("ends");
    expect(item.detail).toBe("1 of 2 accounts used up");
  });
  it("does not guess a time when a reset is unknown or over", () => {
    expect(account("opencode-go", { quotas: { Weekly: limit(100, { ...spent(5), resetAt: null }, { resetAt: null }) } })).toMatchObject({ blocked: true, backAt: null });
    expect(provider("opencode-go", account("opencode-go", { quotas: { Weekly: limit(100, spent(-1)) } })).detail).toBeNull();
  });
});

describe("how long a provider lasts", () => {
  it("counts its accounts as one budget", () => {
    const make = (left, perHour) => account("opencode-go", { quotas: { Monthly: limit(80, runway({ hours: left / perHour, left, perHour })) } });
    const item = provider("opencode-go", make(6, 1), make(12, 1), make(18, 1));
    expect(item.state).toBe("ends");
    expect(item.hours).toBeCloseTo(12);
    expect(item.status).toBe("About 12 h left");
  });
  it("is ready as long as a plan without a limit is there, whatever the balance says", () => {
    const item = provider("os", account("os", { quotas: { agents: agents(0, 4) } }), account("os", { quotas: { balance: balance(6.3, runway({ hours: 400, credit: { amount: 6.3, currency: "USD" }, resetAt: null })) } }));
    expect(item).toMatchObject({ state: "open", status: "Ready", detail: "4 of 4 agents free" });
  });
  it("sorts what needs attention first and sums it up", () => {
    const list = sortProviders([
      provider("idle", account("x", { quotas: { Weekly: limit(1, runway({ state: "idle", hours: null, perHour: 0 })) } })),
      provider("later", account("x", { quotas: { Weekly: limit(50, runway({ hours: 30, left: 30 })) } })),
      provider("empty", account("x", { quotas: { Weekly: limit(100, spent(9)) } })),
      provider("soon", account("x", { quotas: { Weekly: limit(50, runway({ hours: 3, left: 3 })) } })),
      provider("waiting", account("x", null, { loading: true })),
    ]);
    expect(list.map((item) => item.label)).toEqual(["empty", "soon", "later", "idle", "waiting"]);
    const overall = overallStatus(list, now);
    expect(overall).toMatchObject({ loading: true, total: 5, ready: 4 });
    expect(overall.next.label).toBe("soon");
    expect(overall.refill.provider.label).toBe("empty");
    expect(overallStatus([], now)).toMatchObject({ loading: false, total: 0, ready: 0, next: null, refill: null });
  });
});

describe("rows", () => {
  it("shows free agents, also when all are busy or none exist", () => {
    expect(account("x", { quotas: { agents: agents(1, 5) } }).rows[0]).toMatchObject({ left: 80, leftText: "4 of 5", tone: "ok" });
    expect(provider("x", account("x", { quotas: { agents: agents(5, 5) } }))).toMatchObject({ state: "open", status: "All agents busy", tone: "warning" });
    expect(account("x", { quotas: { agents: agents(0, 0) } }).rows[0]).toMatchObject({ left: 0, leftText: "0 of 0" });
    expect(account("x", { quotas: { agents: agents(9, 5) } }).rows[0].leftText).toBe("0 of 5");
  });
  it("shows a balance without a bar and blocks an empty one", () => {
    expect(account("deepseek", { quotas: { "Balance (USD)": balance(6.3) } }).rows[0]).toMatchObject({ left: null, leftText: "$6.30" });
    expect(account("deepseek", { quotas: { "Balance (USD)": balance(0) } })).toMatchObject({ blocked: true });
  });
  it("keeps Claude limits in order, a model limit never blocks the account", () => {
    const limits = [{ kind: "weekly_scoped", model: { name: "Fable" }, percent: 100, resetsAt: at(99), runway: { ...spent(99), scoped: true }, shareOfWeekly: { allowance: 50 } }, { kind: "weekly_all", percent: 14, resetsAt: at(99), runway: runway() }, { kind: "session", percent: 5, resetsAt: at(3), runway: null }];
    const item = account("claude", { limits, quotas: {} });
    expect(item.rows.map((row) => row.name)).toEqual(["Session", "Weekly", "Weekly Fable"]);
    expect(item.blocked).toBe(false);
    expect(item.tight.name).toBe("Weekly");
    const capped = account("claude", { limits: [limits[1]], quotas: {}, usageCaps: { enabled: true, weekly: 80 }, usageCapState: { windows: { weekly: { capped: true } } } });
    expect(capped.rows[0]).toMatchObject({ stopAt: 20, tone: "danger", pace: "Stopped by your cap" });
    expect(capped.blocked).toBe(true);
  });
  it("names and counts tokens", () => {
    const [row] = account("x", { quotas: { "Weekly input": limit(171.65, runway(), { total: 625, unit: "M tokens" }) } }).rows;
    expect(row).toMatchObject({ name: "Weekly input", leftText: "73%", usedText: "172 of 625 M tokens" });
    expect(account("opencode-go", { quotas: { Rolling: limit(3), Weekly: limit(4) } }).rows.map((r) => r.name)).toEqual(["Session", "Weekly"]);
  });
  it("survives odd data", () => {
    const odd = [null, undefined, NaN, -5, 250, "x", Infinity];
    for (const used of odd) for (const total of odd) {
      const item = account("x", { quotas: { Weekly: { used, total, resetAt: "never" }, agents: agents(used, total), b: balance(total) } });
      for (const row of item.rows) expect(row.left === null || (row.left >= 0 && row.left <= 100)).toBe(true);
      expect(item.rows.map((row) => `${row.leftText} ${row.usedText}`).join()).not.toMatch(/NaN|undefined|null of/);
      expect(provider("x", item).status).toBeTruthy();
    }
    expect(account("x", { quotas: null }).rows).toEqual([]);
    expect(provider("x", account("x", null, { error: "HTTP 500" }))).toMatchObject({ state: "error", status: "Could not load" });
    expect(provider("x", account("x", { message: "Sign in again" }))).toMatchObject({ state: "error" });
    expect(account("x", { message: "Sign in again" }).error).toBe("Sign in again");
    const quotas = parseQuotaData("x", { quotas: { Weekly: limit(100, spent(5)) } });
    expect(provider("x", account("x", { quotas: { Weekly: limit(100, spent(5)) } }, { quotas: [], hidden: quotas })).state).toBe("spent");
  });
});

describe("lines of the list", () => {
  it("shows at most three limits, the tightest ones in their usual order", () => {
    const quotas = Object.fromEntries([90, 5, 60, 70, 80].map((hours, i) => [`L${i}`, limit(50, runway({ hours }))]));
    const { lines, more, unit } = listLines(provider("x", account("x", { quotas: { ...quotas, agents: agents(1, 5) } })));
    expect(lines.map((line) => line.name)).toEqual(["L1", "L2", "L3"]);
    expect([more, unit]).toEqual([2, "limit"]);
  });
  it("shows one line per account", () => {
    const make = (name) => account("x", { quotas: { Weekly: limit(10, runway({ hours: 50 })), Monthly: limit(90, runway({ hours: 5 })) } }, { name });
    const { lines, more, unit } = listLines(provider("x", ...["a", "b", "c", "d"].map(make)));
    expect(lines.map((line) => [line.label, line.sub])).toEqual([["a", "Monthly"], ["b", "Monthly"], ["c", "Monthly"]]);
    expect([more, unit]).toEqual([1, "account"]);
  });
});
