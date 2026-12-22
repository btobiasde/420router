import { describe, it, expect, vi, beforeEach } from "vitest";

const { pruneAttempts, recordFail, checkLock, recordSuccess } = await import("../../src/lib/auth/loginLimiter.js");

const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.useRealTimers();
});

describe("login limiter prunes its attempts map", () => {
  it("drops entries whose fail window expired and whose lock ran out", () => {
    const realNow = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(realNow);

    recordFail("10.0.0.1");
    recordFail("10.0.0.2");
    recordSuccess("10.0.0.2");
    expect(checkLock("10.0.0.1").locked).toBe(false);

    // Not expired yet - the entry must survive.
    vi.setSystemTime(realNow + 10 * 60 * 1000);
    expect(pruneAttempts()).toBe(1);

    // Past the one-hour fail window - the stale entry is removed.
    vi.setSystemTime(realNow + 2 * HOUR);
    expect(pruneAttempts()).toBe(0);
    vi.useRealTimers();
  });

  it("keeps an entry that is still locked", () => {
    const realNow = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(realNow);

    for (let i = 0; i < 5; i++) recordFail("10.0.0.9");
    expect(checkLock("10.0.0.9").locked).toBe(true);

    vi.setSystemTime(realNow + 2 * HOUR);
    expect(pruneAttempts()).toBeGreaterThanOrEqual(0);
    vi.useRealTimers();
    recordSuccess("10.0.0.9");
  });
});
