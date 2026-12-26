// A distant quota reset is only rechecked every 30 minutes. Clients must still
// be told when the account really works again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RATE_LIMIT_COOLDOWN_MS } from "open-sse/config/errorConfig.js";
import { buildQuotaResetUpdate, getExpectedResetAt } from "open-sse/services/accountFallback.js";
import { rateLimitedResponse } from "open-sse/utils/error.js";
import { getProviderCredentials, markAccountUnavailable } from "@/sse/services/auth.js";

const db = vi.hoisted(() => ({ connections: [], getProviderConnections: vi.fn(), updateProviderConnection: vi.fn() }));
vi.mock("@/lib/localDb", () => ({ ...db, getSettings: async () => ({}), getProxyPools: async () => [], validateApiKey: async () => true }));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

const NOW = Date.parse("2026-12-26T04:06:16Z");
const WEEKLY_RESET = "2027-01-01T22:50:18.000Z";
const SESSION_RESET = "2026-12-26T08:50:26.000Z";
const MODEL = "gpt-6.3-astra";
const KEY = `modelLock_${MODEL}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.connections = ["weekly", "session"].map((id, i) => ({ id, provider: "codex", authType: "oauth", accessToken: "t", isActive: true, priority: i + 1 }));
  db.getProviderConnections.mockImplementation(async () => db.connections);
  db.updateProviderConnection.mockImplementation(async (id, patch) => { Object.assign(db.connections.find((c) => c.id === id), patch); });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const limit = (id, resetIso, status = 429) => markAccountUnavailable(id, status, "The usage limit has been reached", "codex", MODEL, resetIso ? Date.parse(resetIso) : null);

describe("expected reset", () => {
  it("rechecks a weekly limit after 30 min but reports its real reset", async () => {
    db.connections.pop();
    expect((await limit("weekly", WEEKLY_RESET)).cooldownMs).toBe(MAX_RATE_LIMIT_COOLDOWN_MS);
    const blocked = await getProviderCredentials("codex", null, MODEL);
    expect(blocked).toMatchObject({ allRateLimited: true, retryAfter: WEEKLY_RESET });
    vi.setSystemTime(NOW + MAX_RATE_LIMIT_COOLDOWN_MS + 1);
    expect((await getProviderCredentials("codex", null, MODEL)).connectionId).toBe("weekly");
  });

  it("names the account that really frees first", async () => {
    await limit("weekly", WEEKLY_RESET);
    await limit("session", SESSION_RESET);
    expect((await getProviderCredentials("codex", null, MODEL)).retryAfter).toBe(SESSION_RESET);
  });

  it("forgets the weekly reset when a later, short lock replaces it", async () => {
    await limit("weekly", WEEKLY_RESET);
    await limit("weekly", "2026-12-26T04:10:00.000Z");
    expect(getExpectedResetAt(db.connections[0], MODEL)).toBe("2026-12-26T04:10:00.000Z");
  });

  it("ignores a remembered reset once the lock is gone, and keeps other models apart", () => {
    const conn = { [KEY]: null, quotaResets: { [KEY]: WEEKLY_RESET } };
    expect(getExpectedResetAt(conn, MODEL)).toBeNull();
    expect(getExpectedResetAt({ ...conn, modelLock_other: SESSION_RESET }, "other")).toBe(SESSION_RESET);
    expect(buildQuotaResetUpdate({}, KEY)).toEqual({});
    expect(buildQuotaResetUpdate({ quotaResets: { [KEY]: WEEKLY_RESET, a: "x" } }, KEY)).toEqual({ quotaResets: { a: "x" } });
  });

  it("adds the date to a reset that is more than a day away", async () => {
    const text = async (iso) => (await rateLimitedResponse("codex", MODEL, iso, "later").json()).error.message;
    expect(await text(WEEKLY_RESET)).toContain("(2027-01-01 22:50 UTC)");
    expect(await text(SESSION_RESET)).toContain("(08:50 UTC)");
  });
});
