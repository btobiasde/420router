// Usage hours per account: when the router may use it, what stays for the
// owner until the weekly reset, and that no selection path gets around it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderConnections: vi.fn(), getProviderConnectionById: vi.fn(), updateProviderConnection: vi.fn(),
  getUsageForProvider: vi.fn(), requireAdmin: vi.fn(),
}));
vi.mock("@/lib/localDb", () => ({
  getProviderConnections: mocks.getProviderConnections,
  getProviderConnectionById: mocks.getProviderConnectionById,
  updateProviderConnection: mocks.updateProviderConnection,
  validateApiKey: vi.fn(), getSettings: vi.fn(async () => ({})), getProxyPools: vi.fn(async () => []),
}));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: vi.fn(async () => ({})), pickProxyPoolId: vi.fn() }));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("open-sse/services/usage.js", () => ({ getUsageForProvider: mocks.getUsageForProvider }));
vi.mock("@/app/api/usage/[connectionId]/route.js", () => ({ refreshAndUpdateCredentials: async (connection) => ({ connection }) }));
vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: mocks.requireAdmin }));

const { evaluateSchedule, ownerReserve, validateUsageSchedule, weekSegments, describeSchedule } = await import("../../src/shared/services/accountSchedule.js");
const { getScheduleState, saveWeeklyReading, weeklyFromQuotas } = await import("../../src/lib/accountSchedule/state.js");
const { pollReserveUsage } = await import("../../src/lib/accountSchedule/poller.js");
const { getProviderCredentials } = await import("../../src/sse/services/auth.js");
const { probeTargets } = await import("../../src/lib/probes/targets.js");
const { offHoursResponse } = await import("../../open-sse/utils/error.js");
const route = await import("../../src/app/api/providers/[id]/schedule/route.js");

const HOUR = 3600 * 1000;
const WEEKEND = [{ days: [5, 6, 7], start: "00:00", end: "24:00" }];
const schedule = (over = {}) => ({
  enabled: true, timezone: "Europe/Berlin", windows: WEEKEND, freshSession: false, reserve: { enabled: false, percent: 60 }, exception: null, ...over,
});
// Berlin is UTC+1 in December 2026. 25 Dec is a Friday, 30 Dec a Wednesday.
const TUESDAY = Date.parse("2026-12-22T15:00:00Z");
const FRIDAY_NOON = Date.parse("2026-12-25T11:00:00Z");
const RESET_WED = Date.parse("2026-12-30T09:00:00Z");
const RESET_SAT = Date.parse("2026-12-26T09:00:00Z");
const iso = (ms) => new Date(ms).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({ role: "admin" });
  globalThis.__weeklyUsageReadings.readings.clear();
  globalThis.__weeklyUsageReadings.failedAt.clear();
});

describe("time windows", () => {
  it("is closed during the week and opens on Friday, local time", () => {
    const state = evaluateSchedule(schedule(), { nowMs: TUESDAY });
    expect(state).toMatchObject({ open: false, reason: "closed" });
    expect(iso(state.opensAtMs)).toBe("2026-12-24T23:00:00.000Z");
    expect(describeSchedule(state, "Europe/Berlin", TUESDAY)).toBe("Opens Fri 00:00");
  });

  it("joins adjacent days and closes on Sunday at midnight", () => {
    const state = evaluateSchedule(schedule(), { nowMs: FRIDAY_NOON });
    expect(state.open).toBe(true);
    expect(iso(state.closesAtMs)).toBe("2026-12-27T23:00:00.000Z");
  });

  it("stops five hours early when the owner wants a fresh session", () => {
    const s = schedule({ freshSession: true });
    expect(iso(evaluateSchedule(s, { nowMs: FRIDAY_NOON }).closesAtMs)).toBe("2026-12-27T18:00:00.000Z");
    expect(evaluateSchedule(s, { nowMs: Date.parse("2026-12-27T18:30:00Z") }).open).toBe(false);
  });

  it("runs a night window into the next day", () => {
    const s = schedule({ windows: [{ days: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" }] });
    expect(evaluateSchedule(s, { nowMs: Date.parse("2026-12-26T04:00:00Z") }).open).toBe(true);
    expect(evaluateSchedule(s, { nowMs: Date.parse("2026-12-26T05:00:00Z") }).open).toBe(false);
    expect(evaluateSchedule(s, { nowMs: Date.parse("2026-12-27T04:00:00Z") }).open).toBe(false);
  });

  it("keeps wall-clock times on the day the clocks change", () => {
    const s = schedule({ windows: [{ days: [7], start: "00:00", end: "24:00" }] });
    expect(iso(evaluateSchedule(s, { nowMs: Date.parse("2027-03-27T12:00:00Z") }).opensAtMs)).toBe("2027-03-27T23:00:00.000Z");
    expect(iso(evaluateSchedule(s, { nowMs: Date.parse("2027-03-28T10:00:00Z") }).closesAtMs)).toBe("2027-03-28T22:00:00.000Z");
  });

  it("lets a temporary exception win in both directions until it ends", () => {
    const until = iso(TUESDAY + HOUR);
    expect(evaluateSchedule(schedule({ exception: { mode: "allow", until } }), { nowMs: TUESDAY })).toMatchObject({ open: true, reason: "exception" });
    expect(evaluateSchedule(schedule({ exception: { mode: "allow", until } }), { nowMs: TUESDAY + HOUR }).open).toBe(false);
    const paused = evaluateSchedule(schedule({ exception: { mode: "block", until: iso(FRIDAY_NOON + HOUR) } }), { nowMs: FRIDAY_NOON });
    expect(paused).toMatchObject({ open: false, reason: "paused", opensAtMs: FRIDAY_NOON + HOUR });
  });

  it("never closes when every day is allowed and ignores a disabled schedule", () => {
    const always = schedule({ freshSession: true, windows: [{ days: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "24:00" }] });
    expect(evaluateSchedule(always, { nowMs: TUESDAY })).toMatchObject({ open: true, closesAtMs: null });
    expect(evaluateSchedule(schedule({ enabled: false }), { nowMs: TUESDAY })).toBeNull();
    expect(evaluateSchedule(undefined)).toBeNull();
  });
});

describe("owner's share of the weekly limit", () => {
  const s = schedule({ reserve: { enabled: true, percent: 60 } });

  it("keeps only what the owner needs before the reset", () => {
    // Mon 00:00 to Wed 10:00 are 58 of the owner's 96 hours per week.
    expect(ownerReserve(s, RESET_WED, FRIDAY_NOON)).toBeCloseTo(36.3, 1);
    // The reset comes before the owner is back: the rest would expire unused.
    expect(ownerReserve(s, RESET_SAT, FRIDAY_NOON)).toBe(0);
    expect(ownerReserve(s, Date.parse("2027-01-01T11:00:00Z"), FRIDAY_NOON)).toBe(60);
  });

  it("closes at the share and opens again after the reset within the hours", () => {
    const at = (utilization, resetsAtMs = RESET_WED) => evaluateSchedule(s, { nowMs: FRIDAY_NOON, reading: { utilization, resetsAtMs, at: FRIDAY_NOON } });
    expect(at(60).open).toBe(true);
    const closed = at(64);
    expect(closed).toMatchObject({ open: false, reason: "reserve" });
    expect(iso(closed.opensAtMs)).toBe("2026-12-31T23:00:00.000Z");
    expect(at(99, RESET_SAT).open).toBe(true);
  });

  it("does not use the account while its usage is unknown or outdated", () => {
    expect(evaluateSchedule(s, { nowMs: FRIDAY_NOON })).toMatchObject({ open: false, reason: "unknown" });
    const old = { utilization: 5, resetsAtMs: RESET_WED, at: FRIDAY_NOON - 7 * HOUR };
    expect(evaluateSchedule(s, { nowMs: FRIDAY_NOON, reading: old }).reason).toBe("unknown");
  });

  it("treats a reading from before the reset as an empty new week", () => {
    const reading = { utilization: 95, resetsAtMs: FRIDAY_NOON - HOUR, at: FRIDAY_NOON - 2 * HOUR };
    expect(evaluateSchedule(s, { nowMs: FRIDAY_NOON, reading })).toMatchObject({ open: true, usedPercent: 0 });
  });

  it("reads the account-wide weekly limit, not one of a single model", () => {
    const quota = { used: 40, total: 100, resetAt: iso(RESET_WED) };
    for (const name of ["weekly (7d)", "weekly", "Weekly", "Weekly (7d)", "Weekly SuperGrok"]) {
      expect(weeklyFromQuotas({ session: { used: 1, total: 100 }, [name]: quota }, 1)).toEqual({ utilization: 40, resetsAtMs: RESET_WED, at: 1 });
    }
    expect(weeklyFromQuotas({ "weekly sonnet (7d)": quota, review_weekly: quota, Monthly: quota })).toBeNull();
  });
});

describe("validateUsageSchedule", () => {
  it("normalizes good input and rejects bad input", () => {
    const ok = validateUsageSchedule({ ...schedule(), windows: [{ days: [7, 5, 5], start: "08:00", end: "24:00", x: 1 }], extra: 1 });
    expect(ok.value.windows).toEqual([{ days: [5, 7], start: "08:00", end: "24:00" }]);
    expect(ok.value).not.toHaveProperty("extra");
    for (const bad of [
      null, { ...schedule(), timezone: "Mars/One" }, { ...schedule(), windows: [] }, { ...schedule(), windows: [{ days: [], start: "08:00", end: "09:00" }] },
      { ...schedule(), windows: [{ days: [8], start: "08:00", end: "09:00" }] }, { ...schedule(), windows: [{ days: [1], start: "8", end: "09:00" }] },
      { ...schedule(), windows: [{ days: [1], start: "09:00", end: "09:00" }] }, { ...schedule(), reserve: { enabled: true, percent: 100 } },
      { ...schedule(), exception: { mode: "allow", until: "x" } },
    ]) expect(validateUsageSchedule(bad).ok).toBe(false);
  });

  it("splits a night window over two days in the preview", () => {
    expect(weekSegments([{ days: [7], start: "22:00", end: "06:00" }])).toEqual([[[0, 360]], [], [], [], [], [], [[1320, 1440]]]);
  });
});

describe("account selection", () => {
  const NEVER = { ...schedule(), exception: { mode: "block", until: iso(Date.now() + 90 * 24 * HOUR) } };
  const ALWAYS = { ...schedule(), exception: { mode: "allow", until: iso(Date.now() + 90 * 24 * HOUR) } };
  const conn = (id, usageSchedule, extra = {}) => ({ id, provider: "claude", name: id, authType: "oauth", accessToken: `t-${id}`, usageSchedule, providerSpecificData: {}, ...extra });
  const pick = async (list, options) => { mocks.getProviderConnections.mockResolvedValue(list); return getProviderCredentials("claude", null, "claude-opus-5-6", options); };

  it("skips an account outside its hours and uses the next one", async () => {
    expect((await pick([conn("a", NEVER), conn("b")])).connectionId).toBe("b");
    expect((await pick([conn("a", ALWAYS), conn("b")])).connectionId).toBe("a");
  });

  it("says when the first account opens if none is allowed", async () => {
    const result = await pick([conn("a", NEVER)]);
    expect(result).toMatchObject({ allRateLimited: true, offHours: true });
    expect(Date.parse(result.retryAfter)).toBeGreaterThan(Date.now());
  });

  it("cannot be bypassed by a pin or by cap overflow", async () => {
    expect((await pick([conn("a", NEVER), conn("b")], { preferredConnectionId: "a", strictPreferred: true })).offHours).toBe(true);
    expect((await pick([conn("a", NEVER), conn("b")], { preferredConnectionId: "a" })).connectionId).toBe("b");
    const overflow = conn("a", NEVER, { providerSpecificData: { usageCaps: { enabled: true, weekly: 1, session: null, allowOverflow: true } } });
    expect((await pick([overflow])).offHours).toBe(true);
  });

  it("still allows reading a job that was created within the hours", async () => {
    expect((await pick([conn("a", NEVER)], { ignoreSchedule: true })).connectionId).toBe("a");
  });

  it("sends no speed probe to an account outside its hours", () => {
    const base = { provider: "openai-compatible-chat-x", apiKey: "k", isActive: true, providerSpecificData: { baseUrl: "https://api.openscale.so/v1" } };
    const task = { provider: base.provider, connectionId: null };
    expect(probeTargets(task, [{ ...base, id: "a" }, { ...base, id: "b", usageSchedule: NEVER }]).map((c) => c.id)).toEqual(["a"]);
  });

  it("answers 429 without inviting the client to wait for days", async () => {
    const res = offHoursResponse("closed", iso(Date.now() + 48 * HOUR));
    expect(res.status).toBe(429);
    expect(res.headers.get("x-should-retry")).toBe("false");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(47 * 3600);
  });
});

describe("combos", () => {
  it("moves on to the next model when an account is outside its hours", async () => {
    const { handleComboChat } = await import("../../open-sse/services/combo.js");
    const tried = [];
    const res = await handleComboChat({
      body: { messages: [{ role: "user", content: "hi" }] },
      models: ["cc/claude-opus-5-6", "os/deepseek"],
      handleSingleModel: async (body, model) => {
        tried.push(model);
        return model.startsWith("cc/")
          ? offHoursResponse("No claude account is within its allowed usage hours.", iso(Date.now() + 48 * HOUR))
          : new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200, headers: { "content-type": "application/json" } });
      },
      log: { info() {}, warn() {}, debug() {}, error() {} },
      comboName: "schedule-test",
    });
    expect(tried).toEqual(["cc/claude-opus-5-6", "os/deepseek"]);
    expect(res.status).toBe(200);
  });
});

describe("usage polling and API", () => {
  const all = [{ days: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "24:00" }];
  const connection = { id: "c1", provider: "codex", authType: "oauth", accessToken: "secret", isActive: true };
  const put = (body) => route.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "c1" }) });
  const weekly = (used) => ({ quotas: { weekly: { used, total: 100, resetAt: iso(Date.now() + 48 * HOUR) } } });

  it("reads usage only for open accounts with an owner's share, and only when needed", async () => {
    const reserve = { enabled: true, percent: 50 };
    mocks.getUsageForProvider.mockResolvedValue(weekly(10));
    mocks.getProviderConnections.mockResolvedValue([
      { ...connection, usageSchedule: schedule({ windows: all, reserve }) },
      { ...connection, id: "c2", usageSchedule: schedule({ windows: all }) },
      { ...connection, id: "c3", usageSchedule: schedule({ windows: all, reserve, exception: { mode: "block", until: iso(Date.now() + 9 * HOUR) } }) },
      { ...connection, id: "c4" },
    ]);
    await pollReserveUsage();
    await pollReserveUsage();
    expect(mocks.getUsageForProvider).toHaveBeenCalledTimes(1);
    expect(getScheduleState({ ...connection, usageSchedule: schedule({ windows: all, reserve }) })).toMatchObject({ open: true, usedPercent: 10 });
  });

  it("stays closed when the usage cannot be read", async () => {
    mocks.getUsageForProvider.mockRejectedValue(new Error("down"));
    const c = { ...connection, usageSchedule: schedule({ windows: all, reserve: { enabled: true, percent: 50 } }) };
    mocks.getProviderConnections.mockResolvedValue([c]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await pollReserveUsage();
    expect(getScheduleState(c)).toMatchObject({ open: false, reason: "unknown" });
  });

  it("saves the schedule without returning credentials", async () => {
    mocks.getProviderConnectionById.mockResolvedValue(connection);
    mocks.updateProviderConnection.mockImplementation(async (id, data) => ({ ...connection, ...data }));
    mocks.getUsageForProvider.mockResolvedValue(weekly(20));
    const res = await put(schedule({ windows: all, reserve: { enabled: true, percent: 50 } }));
    const json = await res.json();
    expect(json).toMatchObject({ success: true, data: { reserveSupported: true, weekly: { usedPercent: 20 }, connection: { scheduleState: { open: true } } } });
    expect(JSON.stringify(json)).not.toContain("secret");
  });

  it("rejects bad input, accounts without a weekly limit and non-admins", async () => {
    mocks.getProviderConnectionById.mockResolvedValue(connection);
    expect((await put({ enabled: true })).status).toBe(400);
    mocks.getUsageForProvider.mockResolvedValue({ quotas: { session: { used: 1, total: 100 } } });
    expect((await put(schedule({ reserve: { enabled: true, percent: 50 } }))).status).toBe(400);
    mocks.requireAdmin.mockResolvedValue(null);
    expect((await put(schedule())).status).toBe(403);
    expect(mocks.updateProviderConnection).not.toHaveBeenCalled();
  });
});
