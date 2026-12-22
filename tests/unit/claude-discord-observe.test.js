import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { getClaudeUsage } from "../../open-sse/services/usage/claude.js";

const previousObserver = globalThis.__claudeUsageObserver;

afterEach(() => {
  globalThis.__claudeUsageObserver = previousObserver;
  proxyAwareFetch.mockReset();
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

  it("does not notify when Claude returns 429", async () => {
    const seen = [];
    globalThis.__claudeUsageObserver = () => seen.push(1);
    proxyAwareFetch.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) });
    const result = await getClaudeUsage(`sk-ant-oat-429-${Date.now()}`, null, { observe: { id: "acc-2", name: "Bea" } });
    expect(result.quotas).toBeUndefined();
    expect(seen).toEqual([]);
  });
});
