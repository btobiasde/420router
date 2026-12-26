import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodexExecutor } from "open-sse/executors/codex.js";
import { parseUpstreamError } from "open-sse/utils/error.js";
import { isModelLockActive } from "open-sse/services/accountFallback.js";
import { MAX_RATE_LIMIT_COOLDOWN_MS } from "open-sse/config/errorConfig.js";
import { clearAccountError, markAccountUnavailable } from "@/sse/services/auth.js";

const db = vi.hoisted(() => ({ getProviderConnections: vi.fn(), updateProviderConnection: vi.fn() }));
vi.mock("@/lib/localDb", () => db);
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() }));

const NOW = Date.parse("2026-12-26T02:25:59Z");
const RESET = Date.parse("2026-12-26T03:50:14Z");
const MODEL = "gpt-6.3-astra";
const KEY = `modelLock_${MODEL}`;
const ACCOUNT = { id: "primary", testStatus: "active", [KEY]: null, modelLock___all: null };
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.getProviderConnections.mockResolvedValue([ACCOUNT]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function rejectQuota(fields) {
  const error = { type: "usage_limit_reached", message: "The usage limit has been reached", ...fields };
  const response = Response.json({ error }, { status: 429 });
  const parsed = await parseUpstreamError(response, new CodexExecutor());
  return markAccountUnavailable(ACCOUNT.id, parsed.statusCode, parsed.message, "codex", MODEL, parsed.resetsAtMs, parsed.lockScope);
}

describe("Codex quota window", () => {
  it.each([{ resets_at: RESET / 1000 }, { resets_in_seconds: (RESET - NOW) / 1000 }])("keeps the affected model locked until the known reset %o", async (fields) => {
    const result = await rejectQuota(fields);
    expect(result).toEqual({ shouldFallback: true, cooldownMs: RESET - NOW });
    const patch = db.updateProviderConnection.mock.calls[0][1];
    expect(patch[KEY]).toBe(new Date(RESET).toISOString());
    expect(patch).not.toHaveProperty("modelLock___all");
    vi.setSystemTime(NOW + MAX_RATE_LIMIT_COOLDOWN_MS + 1);
    expect(isModelLockActive(patch, MODEL)).toBe(true);
    expect(isModelLockActive(patch, "other")).toBe(false);
    vi.setSystemTime(RESET);
    expect(isModelLockActive(patch, MODEL)).toBe(false);
  });

  it("keeps the short fallback for distant resets and other status codes or providers", async () => {
    expect((await rejectQuota({ resets_in_seconds: 7 * 24 * HOUR / 1000 })).cooldownMs).toBe(MAX_RATE_LIMIT_COOLDOWN_MS);
    for (const [provider, status] of [["codex", 503], ["other", 429]]) {
      const result = await markAccountUnavailable(ACCOUNT.id, status, "Unavailable", provider, MODEL, RESET);
      expect(result.cooldownMs).toBe(MAX_RATE_LIMIT_COOLDOWN_MS);
    }
  });

  it("does not extend a short reset or trust a stale timestamp", async () => {
    expect((await rejectQuota({ resets_in_seconds: 7 })).cooldownMs).toBe(7000);
    const result = await rejectQuota({ resets_at: (NOW - HOUR) / 1000 });
    expect(result.cooldownMs).toBeGreaterThan(0);
    expect(result.cooldownMs).toBeLessThanOrEqual(MAX_RATE_LIMIT_COOLDOWN_MS);
  });
});

describe("successful requests with old lock fields", () => {
  it("does not rewrite an active connection with cleared locks or erase a newer failure", async () => {
    await clearAccountError(ACCOUNT.id, { _connection: ACCOUNT }, MODEL);
    expect(db.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("does not write an empty patch while another model remains unavailable", async () => {
    await clearAccountError(ACCOUNT.id, { ...ACCOUNT, testStatus: "unavailable", modelLock_other: new Date(RESET).toISOString() }, MODEL);
    expect(db.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("still clears expired locks and stale health after a success", async () => {
    await clearAccountError(ACCOUNT.id, { ...ACCOUNT, [KEY]: new Date(NOW - 1).toISOString(), testStatus: "unavailable", lastError: "limited" }, MODEL);
    expect(db.updateProviderConnection).toHaveBeenCalledWith(ACCOUNT.id, expect.objectContaining({ [KEY]: null, testStatus: "active", lastError: null }));
  });
});
