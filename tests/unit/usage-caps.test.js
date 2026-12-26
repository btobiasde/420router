import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  updateProviderConnection: vi.fn(),
  getSettings: vi.fn(),
  getProxyPools: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getProviderConnections: dbMocks.getProviderConnections,
  validateApiKey: vi.fn(),
  updateProviderConnection: dbMocks.updateProviderConnection,
  getSettings: dbMocks.getSettings,
  getProxyPools: dbMocks.getProxyPools,
}));
vi.mock("@/lib/network/connectionProxy", () => ({
  resolveConnectionProxyConfig: dbMocks.resolveConnectionProxyConfig,
  pickProxyPoolId: vi.fn(),
}));
vi.mock("@/shared/constants/providers.js", () => ({
  FREE_PROVIDERS: {},
  resolveProviderId: (provider) => provider,
}));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("open-sse/services/usage/claude.js", () => ({
  getCachedClaudeUsage: vi.fn(() => null),
  getClaudeUsage: vi.fn(),
  consumeClaudeResetGrant: vi.fn(),
}));

import { parseClaudeUtilizationHeaders } from "../../open-sse/services/claudeRateLimit.js";
import {
  evaluateUsageCap,
  evaluateUsageCapState,
  getClaudeUtilizationStore,
  mergeClaudeUsage,
  recordClaudeUtilization,
  validateUsageCaps,
} from "../../open-sse/services/usageCaps.js";

const { getProviderCredentials } = await import("../../src/sse/services/auth.js");

const NOW = Math.floor(Date.now() / 1000) * 1000;
const HOUR_MS = 60 * 60 * 1000;

function claudeConnection(id, { weekly = null, session = null, enabled = true, allowOverflow = false } = {}) {
  return {
    id,
    provider: "claude",
    name: id,
    authType: "oauth",
    accessToken: `tok-${id}`,
    providerSpecificData: {
      usageCaps: { enabled, weekly, session, allowOverflow },
    },
  };
}

function setLiveUsage(connectionId, usage) {
  getClaudeUtilizationStore().set(connectionId, { ...usage, updatedAt: NOW });
}

beforeEach(() => {
  vi.clearAllMocks();
  getClaudeUtilizationStore().clear();
  dbMocks.getSettings.mockResolvedValue({});
  dbMocks.resolveConnectionProxyConfig.mockResolvedValue({});
  dbMocks.updateProviderConnection.mockResolvedValue({});
});

describe("parsing Anthropic utilization headers", () => {
  it("converts fractions to percentages and resets to milliseconds", () => {
    const headers = new Headers({
      "anthropic-ratelimit-unified-7d-utilization": "0.08",
      "anthropic-ratelimit-unified-7d-reset": "1798128000",
      "anthropic-ratelimit-unified-5h-utilization": "0.5",
      "anthropic-ratelimit-unified-5h-reset": "1798000000",
    });
    expect(parseClaudeUtilizationHeaders(headers)).toEqual({
      weekly: { utilization: 8, resetsAtMs: 1798128000 * 1000 },
      session: { utilization: 50, resetsAtMs: 1798000000 * 1000 },
    });
  });

  it("returns null windows when headers are missing", () => {
    expect(parseClaudeUtilizationHeaders(new Headers())).toEqual({ weekly: null, session: null });
    expect(parseClaudeUtilizationHeaders(null)).toEqual({ weekly: null, session: null });
    expect(parseClaudeUtilizationHeaders(new Headers({ "anthropic-ratelimit-unified-5h-utilization": "0.2" }))).toEqual({
      weekly: null,
      session: { utilization: 20, resetsAtMs: null },
    });
  });

  it("ignores garbage values and out-of-range fractions", () => {
    const headers = new Headers({
      "anthropic-ratelimit-unified-7d-utilization": "abc",
      "anthropic-ratelimit-unified-7d-reset": "1798128000",
      "anthropic-ratelimit-unified-5h-utilization": "1.5",
      "anthropic-ratelimit-unified-5h-reset": "nope",
    });
    expect(parseClaudeUtilizationHeaders(headers)).toEqual({ weekly: null, session: null });
    const resetGarbage = new Headers({
      "anthropic-ratelimit-unified-7d-utilization": "0.1",
      "anthropic-ratelimit-unified-7d-reset": "garbage",
    });
    expect(parseClaudeUtilizationHeaders(resetGarbage).weekly).toEqual({ utilization: 10, resetsAtMs: null });
  });

  it("records utilization per connection and merges partial updates", () => {
    recordClaudeUtilization("conn-a", new Headers({
      "anthropic-ratelimit-unified-7d-utilization": "0.08",
      "anthropic-ratelimit-unified-7d-reset": "1798128000",
    }), NOW);
    recordClaudeUtilization("conn-a", new Headers({
      "anthropic-ratelimit-unified-5h-utilization": "0.42",
      "anthropic-ratelimit-unified-5h-reset": "1798000000",
    }), NOW);
    expect(getClaudeUtilizationStore().get("conn-a")).toEqual({
      weekly: { utilization: 8, resetsAtMs: 1798128000 * 1000 },
      session: { utilization: 42, resetsAtMs: 1798000000 * 1000 },
      updatedAt: NOW,
    });
  });
});

describe("evaluateUsageCap", () => {
  const resetMs = NOW + 2 * HOUR_MS;
  const usage = { weekly: { utilization: 10, resetsAtMs: resetMs }, session: null };

  it("does not cap below the limit", () => {
    const caps = { enabled: true, weekly: 10, session: null, allowOverflow: false };
    expect(evaluateUsageCap(caps, { weekly: { utilization: 9.9, resetsAtMs: resetMs } }, NOW).capped).toBe(false);
  });

  it("caps at and above the limit", () => {
    const caps = { enabled: true, weekly: 10, session: null, allowOverflow: false };
    expect(evaluateUsageCap(caps, usage, NOW)).toEqual({
      capped: true,
      until: resetMs,
      window: "weekly",
      utilization: 10,
      cap: 10,
    });
    expect(evaluateUsageCap(caps, { weekly: { utilization: 25, resetsAtMs: resetMs } }, NOW).capped).toBe(true);
  });

  it("treats an expired reset as 0 utilization", () => {
    const caps = { enabled: true, weekly: 10, session: null, allowOverflow: false };
    const expired = { weekly: { utilization: 80, resetsAtMs: NOW - 1000 }, session: null };
    const result = evaluateUsageCap(caps, expired, NOW);
    expect(result.capped).toBe(false);
    expect(evaluateUsageCapState(caps, expired, NOW).windows.weekly).toEqual({
      cap: 10,
      utilization: 0,
      capped: false,
      until: null,
    });
  });

  it("ignores disabled caps and null caps", () => {
    expect(evaluateUsageCap({ enabled: false, weekly: 10, session: 10 }, usage, NOW).capped).toBe(false);
    expect(evaluateUsageCap({ enabled: true, weekly: null, session: null }, usage, NOW).capped).toBe(false);
    expect(evaluateUsageCap(null, usage, NOW).capped).toBe(false);
  });

  it("picks the earliest reset when both windows are capped", () => {
    const caps = { enabled: true, weekly: 10, session: 5, allowOverflow: false };
    const both = {
      weekly: { utilization: 20, resetsAtMs: NOW + 7 * HOUR_MS },
      session: { utilization: 30, resetsAtMs: NOW + 1 * HOUR_MS },
    };
    const result = evaluateUsageCap(caps, both, NOW);
    expect(result.window).toBe("session");
    expect(result.until).toBe(NOW + 1 * HOUR_MS);
  });

  it("merges live usage over cached quotas", () => {
    const merged = mergeClaudeUsage(
      { weekly: { utilization: 8, resetsAtMs: resetMs }, session: null },
      {
        "weekly (7d)": { used: 50, resetAt: new Date(resetMs).toISOString() },
        "session (5h)": { used: 12, resetAt: new Date(resetMs).toISOString() },
      },
    );
    expect(merged.weekly.utilization).toBe(8);
    expect(merged.session.utilization).toBe(12);
  });
});

describe("validateUsageCaps", () => {
  it("accepts valid caps and normalizes missing fields", () => {
    expect(validateUsageCaps({ enabled: true, weekly: 10, session: null, allowOverflow: false })).toEqual({
      ok: true,
      value: { enabled: true, weekly: 10, session: null, allowOverflow: false },
    });
    expect(validateUsageCaps({ enabled: true, weekly: 1, session: 100 })).toEqual({
      ok: true,
      value: { enabled: true, weekly: 1, session: 100, allowOverflow: false },
    });
  });

  it("rejects out-of-range numbers, wrong types and unknown keys", () => {
    expect(validateUsageCaps({ enabled: true, weekly: 0 }).ok).toBe(false);
    expect(validateUsageCaps({ enabled: true, weekly: 101 }).ok).toBe(false);
    expect(validateUsageCaps({ enabled: true, weekly: "10" }).ok).toBe(false);
    expect(validateUsageCaps({ enabled: "yes" }).ok).toBe(false);
    expect(validateUsageCaps({ enabled: true, allowOverflow: 1 }).ok).toBe(false);
    expect(validateUsageCaps({ enabled: true, extra: 1 }).ok).toBe(false);
    expect(validateUsageCaps(null).ok).toBe(false);
  });
});

describe("getProviderCredentials with usage caps", () => {
  beforeEach(() => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(NOW);
    return () => clock.mockRestore();
  });

  it("skips a capped Claude account and picks the free one", async () => {
    const capped = claudeConnection("claude-a", { weekly: 10 });
    const free = claudeConnection("claude-b");
    dbMocks.getProviderConnections.mockResolvedValue([capped, free]);
    setLiveUsage("claude-a", { weekly: { utilization: 12, resetsAtMs: NOW + HOUR_MS } });

    const result = await getProviderCredentials("claude", null, "claude-fable-5");
    expect(result.connectionId).toBe("claude-b");
  });

  it("returns allRateLimited with the earliest cap reset when all accounts are capped", async () => {
    const a = claudeConnection("claude-a", { weekly: 10 });
    const b = claudeConnection("claude-b", { session: 5 });
    dbMocks.getProviderConnections.mockResolvedValue([a, b]);
    setLiveUsage("claude-a", { weekly: { utilization: 30, resetsAtMs: NOW + 3 * HOUR_MS } });
    setLiveUsage("claude-b", { session: { utilization: 5, resetsAtMs: NOW + 1 * HOUR_MS } });

    const result = await getProviderCredentials("claude", null, "claude-fable-5");
    expect(result.allRateLimited).toBe(true);
    expect(result.lastError).toBe("Usage cap reached");
    expect(result.retryAfter).toBe(new Date(NOW + 1 * HOUR_MS).toISOString());
    expect(dbMocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("uses a capped account when allowOverflow is set and every account is capped", async () => {
    const a = claudeConnection("claude-a", { weekly: 10, allowOverflow: true });
    const b = claudeConnection("claude-b", { weekly: 10 });
    dbMocks.getProviderConnections.mockResolvedValue([a, b]);
    setLiveUsage("claude-a", { weekly: { utilization: 50, resetsAtMs: NOW + HOUR_MS } });
    setLiveUsage("claude-b", { weekly: { utilization: 50, resetsAtMs: NOW + HOUR_MS } });

    const result = await getProviderCredentials("claude", null, "claude-fable-5");
    expect(result.connectionId).toBe("claude-a");
  });

  it("treats a pinned capped account like a locked one unless allowOverflow is set", async () => {
    const capped = claudeConnection("claude-a", { weekly: 10 });
    const free = claudeConnection("claude-b");
    dbMocks.getProviderConnections.mockResolvedValue([capped, free]);
    setLiveUsage("claude-a", { weekly: { utilization: 15, resetsAtMs: NOW + HOUR_MS } });

    const pinned = await getProviderCredentials("claude", null, "claude-fable-5", {
      preferredConnectionId: "claude-a",
      strictPreferred: true,
    });
    expect(pinned.allRateLimited).toBe(true);
    expect(pinned.lastError).toBe("Usage cap reached");
  });

  it("leaves non-Claude providers unaffected", async () => {
    const connection = {
      id: "openai-a",
      provider: "openai",
      authType: "oauth",
      accessToken: "tok-openai-a",
      providerSpecificData: { usageCaps: { enabled: true, weekly: 1 } },
    };
    dbMocks.getProviderConnections.mockResolvedValue([connection]);
    setLiveUsage("openai-a", { weekly: { utilization: 99, resetsAtMs: NOW + HOUR_MS } });

    const result = await getProviderCredentials("openai", null, "gpt-5");
    expect(result.connectionId).toBe("openai-a");
  });
});
