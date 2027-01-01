// Wording, colors and the sum per provider of the runway estimate.
import { describe, expect, it } from "vitest";
import { bindingRunway, byUrgency, formatSpan, providerRunway, runwayText, runwayTone } from "../../src/shared/utils/runway.js";
import { getAccountHeadline, parseQuotaData } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js";

const NOW = Date.parse("2027-01-01T06:00:00Z"), HOUR = 3600000;
const at = (hours) => new Date(NOW + hours * HOUR).toISOString();
const limit = (over = {}) => ({ state: "ends", hours: 9, left: 9, perHour: 1, resetAt: at(72), long: true, scoped: false, credit: null, ...over });
const money = (amount, currency = "USD") => limit({ left: amount, resetAt: null, credit: { amount, currency } });

describe("words", () => {
  it("rounds a span to what an estimate can carry", () => {
    expect([0.001, 0.5, 9.4, 23.6, 28, 71.9, 350, 3000].map(formatSpan)).toEqual(["1 min", "30 min", "9 h", "1 d", "1 d 4 h", "3 d", "15 days", "4 months"]);
    expect([NaN, -1, Infinity, undefined].map(formatSpan)).toEqual([null, null, null, null]);
  });
  it("has one sentence and one tone per state", () => {
    expect([limit(), limit({ state: "lasts" }), limit({ state: "idle" }), limit({ state: "spent" }), null].map(runwayText)).toEqual(["About 9 h left at this pace", "Lasts until the reset", "Not in use right now", "Used up", null]);
    expect([limit({ hours: 5 }), limit({ hours: 30 }), limit({ state: "lasts" }), limit({ state: "idle" }), limit({ state: "spent" }), null].map(runwayTone)).toEqual(["danger", "warning", "ok", "muted", "danger", "muted"]);
    expect([5, 100, 400].map((hours) => runwayTone({ ...money(5), hours }))).toEqual(["danger", "warning", "ok"]);
  });
});

describe("accounts and providers", () => {
  it("takes the long limit with the least left", () => {
    const month = limit({ left: 3 });
    expect(bindingRunway([limit({ left: 1, long: false }), limit({ left: 1, scoped: true }), limit({ left: 5 }), month, null])).toBe(month);
    const spent = limit({ state: "spent", left: 0 });
    expect(bindingRunway([month, spent])).toBe(spent);
    expect(bindingRunway([limit({ long: false })])).toBeNull();
  });
  it("adds accounts up because the router moves on to the next one", () => {
    const two = [{ runways: [limit({ left: 10, perHour: 1 })] }, { runways: [limit({ left: 20, perHour: 2 })] }];
    expect(providerRunway(two, NOW)).toMatchObject({ state: "ends", hours: 10, endsAt: at(10), tracked: 2 });
    expect(providerRunway([...two, { runways: [limit({ state: "spent", left: 0, perHour: 0 })] }], NOW).hours).toBe(10);
    expect(providerRunway([{ runways: [limit({ left: 500, resetAt: at(100) })] }, { runways: [limit({ resetAt: at(72) })] }], NOW)).toMatchObject({ state: "lasts", resetAt: at(72) });
  });
  it("knows used up, unused, unknown and balances", () => {
    expect(providerRunway([{ runways: [limit({ state: "spent" })] }], NOW).state).toBe("spent");
    expect(providerRunway([{ runways: [limit({ state: "idle", perHour: 0 })] }], NOW).state).toBe("idle");
    expect(providerRunway([{ runways: [] }, { runways: [null] }], NOW).state).toBe("unknown");
    expect(providerRunway([{ runways: [money(4)] }, { runways: [money(2)] }], NOW)).toMatchObject({ hours: 3, credit: { amount: 6, currency: "USD" }, resetAt: null });
    expect(providerRunway([{ runways: [money(4)] }, { runways: [money(2, "CNY")] }], NOW).credit).toBeNull();
  });
  it("lists the soonest end first", () => {
    const rows = [["idle"], ["ends", 30], ["lasts"], ["ends", 2], ["spent", 0]].map(([state, hours = null]) => ({ runway: { state, hours } }));
    expect(rows.sort(byUrgency).map((r) => r.runway.hours ?? r.runway.state)).toEqual([0, 2, 30, "lasts", "idle"]);
  });
});

describe("limits page data", () => {
  const NODE = "openai-compatible-chat-1";
  const headline = (data) => getAccountHeadline(NODE, { quotas: parseQuotaData(NODE, data), raw: data });
  it("shows a balance as money, not as a percentage", () => {
    const runway = money(6.31);
    expect(headline({ quotas: { balance: { name: "Balance", used: 0, total: 6.31, isCreditBalance: true, currency: "USD", runway } } })).toMatchObject({ credit: { amount: 6.31, currency: "USD" }, percentLeft: null, runway });
  });
  it("puts the estimate of the shown limit next to it", () => {
    const session = limit({ long: false, hours: 0.1 }), weekly = limit({ hours: 14 });
    const quotas = { session: { used: 91, total: 100, resetAt: at(4), runway: session }, weekly: { used: 30, total: 100, resetAt: at(160), runway: weekly } };
    expect(headline({ quotas })).toMatchObject({ percentLeft: 9, runway: session });
  });
  it("does not take busy agent slots or the overflow balance for a used up limit", () => {
    const weekly = { used: 100, total: 625, unit: "M tokens", resetAt: at(160), runway: limit() };
    const out = headline({ quotas: { "Weekly input": weekly, balance: { name: "Balance", used: 0, total: 2, isCreditBalance: true }, agents: { name: "Agents", used: 4, total: 4, emptyMessage: "Live" } } });
    expect(out).toMatchObject({ percentLeft: 84, credit: null, runway: weekly.runway });
    expect(headline({ quotas: { agents: { name: "Agents", used: 4, total: 4, emptyMessage: "Live" } } }).agents).toEqual({ running: 4, max: 4 });
  });
});
