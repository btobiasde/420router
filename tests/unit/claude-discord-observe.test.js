import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { getCachedClaudeUsage, getClaudeUsage } from "../../open-sse/services/usage/claude.js";

const previousObserver = globalThis.__claudeUsageObserver;

afterEach(() => {
  globalThis.__claudeUsageObserver = previousObserver;
  proxyAwareFetch.mockReset();
  vi.useRealTimers();
});

function okUsage(utilization) {
  proxyAwareFetch.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({
      seven_day: { utilization, resets_at: "2026-12-01T00:00:00.000Z" },
    }),
  });
}

describe("getClaudeUsage observer", () => {
  it("notifies once per fresh read and skips the cache", async () => {
    const seen = [];
    globalThis.__claudeUsageObserver = (info) => seen.push(info);
    const token = `sk-ant-oat-observe-${Date.now()}`;
    okUsage(40);
    await getClaudeUsage(token, null, { observe: { id: "acc-1", name: "Ada" } });
    await getClaudeUsage(token, null, { observe: { id: "acc-1", name: "Ada" } });
    expect(proxyAwareFetch).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(1);
    expect(seen[0].id).toBe("acc-1");
    expect(seen[0].name).toBe("Ada");
    expect(seen[0].usage.quotas["weekly (7d)"].used).toBe(40);

    okUsage(10);
    await getClaudeUsage(token, null, { force: true, observe: { id: "acc-1", name: "Ada" } });
    expect(proxyAwareFetch).toHaveBeenCalledTimes(2);
    expect(seen).toHaveLength(2);
    expect(seen[1].usage.quotas["weekly (7d)"].used).toBe(10);
  });

  it("publishes limits-only usage and reset grants to the observer", async () => {
    const observe = { id: "limits-only" };
    const resetAt = "2027-01-03T12:00:00.000Z";
    globalThis.__claudeUsageObserver = vi.fn();
    proxyAwareFetch.mockResolvedValueOnce(Response.json({
      five_hour: null, seven_day: null,
      limits: [
        { kind: "session", percent: 0, resets_at: resetAt },
        { kind: "weekly_all", percent: 42, is_active: false, resets_at: resetAt },
        { kind: "weekly_scoped", percent: 19, scope: { model: { display_name: "Opus" } } },
      ],
      cedar_ember: { eligible: true, grants: [{ id: "refill", resets_left: 2 }] },
    }));
    const usage = await getClaudeUsage("limits-only", null, { observe });
    expect(usage.quotas).toMatchObject({
      "session (5h)": { used: 0, resetAt }, "weekly (7d)": { used: 42, resetAt }, "weekly opus (7d)": { used: 19 },
    });
    expect(usage.resetCredits.availableCount).toBe(2);
    expect(globalThis.__claudeUsageObserver).toHaveBeenCalledWith(expect.objectContaining({ usage }));
  });

  it("uses missing deadlines from limits without overwriting existing readings", async () => {
    const resetAt = "2027-01-03T12:00:00.000Z";
    proxyAwareFetch.mockResolvedValueOnce(Response.json({
      five_hour: { utilization: 12, resets_at: resetAt }, seven_day: { utilization: 21, resets_at: null },
      limits: [{ kind: "weekly_all", percent: 22, resets_at: resetAt }, { kind: "session", percent: 42 }],
    }));
    const usage = await getClaudeUsage("mixed");
    expect(usage.quotas).toMatchObject({ "weekly (7d)": { used: 21, resetAt }, "session (5h)": { used: 12, resetAt } });
    expect(usage.limits.find((row) => row.kind === "session").resetsAt).toBe(resetAt);
  });

  it("observes credits even if the response contains no utilization percentages", async () => {
    globalThis.__claudeUsageObserver = vi.fn();
    const observe = { id: "grants-only" };
    proxyAwareFetch.mockResolvedValueOnce(Response.json({
      cedar_ember: { eligible: true, grants: [{ id: "refill", resets_left: 1 }] },
    }));
    const usage = await getClaudeUsage("grants-only", null, { observe });
    expect(usage.quotas).toEqual({});
    expect(usage.resetCredits.availableCount).toBe(1);
    expect(globalThis.__claudeUsageObserver).toHaveBeenCalledWith(expect.objectContaining({ usage }));
  });

  it("uses the grant deadline as a fallback for a weekly window", async () => {
    const resetAt = "2027-01-03T12:00:00.000Z";
    proxyAwareFetch.mockResolvedValueOnce(Response.json({
      seven_day: { utilization: 0 }, cedar_ember: { eligible: true, weekly_resets_at: resetAt, grants: [] },
    }));
    const usage = await getClaudeUsage("grant-deadline");
    expect(usage.quotas["weekly (7d)"]).toMatchObject({ resetAt, used: 0 });
  });

  it("retries normally after the cooldown rather than caching the failed request forever", async () => {
    vi.useFakeTimers();
    const token = "sk-ant-oat-test-cooldown";
    proxyAwareFetch.mockResolvedValueOnce({ ok: false, status: 429 });
    await getClaudeUsage(token);
    await getClaudeUsage(token);
    expect(proxyAwareFetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(6 * 60 * 1000);
    okUsage(28);
    const results = await Promise.all([getClaudeUsage(token), getClaudeUsage(token)]);
    expect(proxyAwareFetch).toHaveBeenCalledTimes(2);
    expect(results[0].quotas["weekly (7d)"].used).toBe(28);
    expect(results[1]).toEqual(results[0]);
  });

  it("keeps the previous reading on transient failure but recovers without force", async () => {
    vi.useFakeTimers();
    const token = "transient";
    okUsage(21);
    const first = await getClaudeUsage(token);
    vi.advanceTimersByTime(6 * 60 * 1000);
    proxyAwareFetch.mockRejectedValueOnce(new Error("offline"));
    expect(await getClaudeUsage(token)).toEqual(first);
    expect(getCachedClaudeUsage(token)).toEqual(first);
    okUsage(37);
    expect((await getClaudeUsage(token)).quotas["weekly (7d)"].used).toBe(37);
  });

  it("does not notify when Claude returns 429", async () => {
    const seen = [];
    globalThis.__claudeUsageObserver = () => seen.push(1);
    proxyAwareFetch.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) });
    const result = await getClaudeUsage(`sk-ant-oat-429-${Date.now()}`, null, { observe: { id: "acc-2", name: "Bea" } });
    expect(result.quotas).toBeUndefined();
    expect(seen).toEqual([]);
  });
});
