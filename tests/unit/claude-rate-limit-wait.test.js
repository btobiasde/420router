import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAnthropicRateLimit } from "../../open-sse/services/claudeRateLimit.js";
import { inlineWaitMs, MAX_INLINE_WAIT_MS, waitOrAbort } from "../../open-sse/services/rateLimitWait.js";
import { getModelLockUntil } from "../../open-sse/services/accountFallback.js";
import { rateLimitedResponse } from "../../open-sse/utils/error.js";

// The 503 seen in Claude Code: a prepaid key hit its per-minute Fable limit
// (free again in ~2 s), the Max accounts were at their 5 h limit, the router
// locked all four for 5 min and answered 503. The fix: read the exact reset
// from Anthropic, wait in place for short locks, and answer a real 429 with
// retry-after when the wait is long so Claude Code resends by itself.

const NOW = Date.parse("2026-11-22T02:00:00Z");

describe("reading Anthropic 429 headers", () => {
  it("Max account at its 5 h limit: account-wide lock until the unified reset", () => {
    const headers = new Headers({
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-representative-claim": "five_hour",
      "anthropic-ratelimit-unified-reset": String(NOW / 1000 + 1990),
      "retry-after": "1990",
    });
    const limit = parseAnthropicRateLimit(headers, 429, NOW);
    expect(limit.scope).toBe("account");
    expect(limit.resetsAtMs).toBe(NOW + 1990 * 1000);
  });

  it("weekly per-model limit: locks only that model", () => {
    const headers = new Headers({
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-representative-claim": "seven_day_opus",
      "anthropic-ratelimit-unified-reset": String(NOW / 1000 + 3600),
    });
    expect(parseAnthropicRateLimit(headers, 429, NOW).scope).toBe("model");
  });

  it("API key per-minute limit: frees after retry-after seconds", () => {
    const headers = new Headers({ "retry-after": "2", "anthropic-ratelimit-input-tokens-remaining": "0" });
    const limit = parseAnthropicRateLimit(headers, 429, NOW);
    expect(limit.scope).toBe("model");
    expect(limit.resetsAtMs).toBe(NOW + 2000);
  });

  it("falls back to the per-minute reset header when retry-after is missing", () => {
    const headers = new Headers({
      "anthropic-ratelimit-input-tokens-remaining": "0",
      "anthropic-ratelimit-input-tokens-reset": new Date(NOW + 7000).toISOString(),
    });
    expect(parseAnthropicRateLimit(headers, 429, NOW).resetsAtMs).toBe(NOW + 7000);
  });

  it("returns nothing for non-429 or headerless responses", () => {
    expect(parseAnthropicRateLimit(new Headers({ "retry-after": "5" }), 500, NOW)).toBeNull();
    expect(parseAnthropicRateLimit(new Headers({}), 429, NOW)).toBeNull();
  });
});

describe("waiting in the router", () => {
  it("absorbs a lock that frees within seconds", () => {
    const wait = inlineWaitMs(new Date(NOW + 2000).toISOString(), 0, NOW);
    expect(wait).toBeGreaterThan(2000);
    expect(wait).toBeLessThan(3000);
  });

  it("never waits beyond the cap, per request", () => {
    expect(inlineWaitMs(new Date(NOW + 60_000).toISOString(), 0, NOW)).toBe(0);
    expect(inlineWaitMs(new Date(NOW + 5000).toISOString(), MAX_INLINE_WAIT_MS - 1000, NOW)).toBe(0);
  });

  it("stops waiting when the client disconnects", async () => {
    const ctrl = new AbortController();
    const p = waitOrAbort(10_000, ctrl.signal);
    ctrl.abort();
    await expect(p).resolves.toBe(false);
  });
});

describe("lock time for the requested model", () => {
  it("uses the model's own lock, not the earliest lock on the account", () => {
    const conn = {
      "modelLock_claude-opus-5-5": new Date(Date.now() + 60_000).toISOString(),
      "modelLock_claude-fable-5-2": new Date(Date.now() + 4 * 3600_000).toISOString(),
    };
    const until = new Date(getModelLockUntil(conn, "claude-fable-5-2")).getTime();
    expect(until).toBeGreaterThan(Date.now() + 3 * 3600_000);
  });

  it("an account-wide lock blocks every model", () => {
    const conn = { modelLock___all: new Date(Date.now() + 30 * 60_000).toISOString() };
    expect(getModelLockUntil(conn, "claude-haiku-5-5")).not.toBeNull();
  });
});

describe("answer when every account is limited", () => {
  beforeEach(() => vi.useFakeTimers({ now: NOW }));
  afterEach(() => vi.useRealTimers());

  it("is a 429 rate_limit_error with an exact retry-after, retryable", async () => {
    const res = rateLimitedResponse("claude", "claude-fable-5-2", new Date(NOW + 1990 * 1000).toISOString(), "reset after 33m 10s");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("1990");
    expect(res.headers.get("x-should-retry")).toBe("true");
    const body = await res.json();
    expect(body.type).toBe("error");
    expect(body.error.type).toBe("rate_limit_error");
    expect(body.error.message).toContain("claude-fable-5-2");
  });
});
