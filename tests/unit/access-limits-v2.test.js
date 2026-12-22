import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getApiKeyBySecret: vi.fn(),
  getUserById: vi.fn(),
  listKeySecretsForUser: vi.fn(),
  sumCostForKeys: vi.fn(),
  spendBreakdownForKeys: vi.fn(),
}));

vi.mock("../../src/lib/db/repos/apiKeysRepo.js", () => ({
  getApiKeyBySecret: mocks.getApiKeyBySecret,
}));
vi.mock("../../src/lib/db/repos/usersRepo.js", () => ({
  getUserById: mocks.getUserById,
  listKeySecretsForUser: mocks.listKeySecretsForUser,
  sumCostForKeys: mocks.sumCostForKeys,
  spendBreakdownForKeys: mocks.spendBreakdownForKeys,
}));

const {
  windowStartIso,
  windowEndIso,
  modelMatches,
  ruleUsageKey,
  denialForLimits,
  normalizeLimits,
  formatUtcReset,
} = await import("../../src/lib/access/limits.js");
const { parseLimits } = await import("../../src/lib/access/validate.js");
const {
  accessDenialForSecret,
  usageSnapshotForUser,
  clearAccessUsageCache,
} = await import("../../src/lib/access/enforce.js");

const EMPTY_LISTS = () => ({ providers: [], models: [] });

function limitsWith(rules = [], blocked = null, allowOnly = null) {
  return {
    rules,
    blocked: blocked || EMPTY_LISTS(),
    allowOnly: allowOnly || EMPTY_LISTS(),
  };
}

function usedMap(values) {
  return (rule) => values[ruleUsageKey(rule)] ?? 0;
}

describe("limit windows (UTC)", () => {
  const friday = new Date("2026-12-18T15:30:00Z");

  it("day starts at 00:00 UTC", () => {
    expect(windowStartIso("day", friday)).toBe("2026-12-18T00:00:00.000Z");
    expect(windowEndIso("day", friday)).toBe("2026-12-19T00:00:00.000Z");
  });

  it("week starts on Monday 00:00 UTC", () => {
    expect(windowStartIso("week", friday)).toBe("2026-12-14T00:00:00.000Z");
    expect(windowEndIso("week", friday)).toBe("2026-12-21T00:00:00.000Z");
    const sunday = new Date("2026-12-20T23:59:59Z");
    expect(windowStartIso("week", sunday)).toBe("2026-12-14T00:00:00.000Z");
    const monday = new Date("2026-12-21T00:00:00Z");
    expect(windowStartIso("week", monday)).toBe("2026-12-21T00:00:00.000Z");
  });

  it("month starts on the 1st 00:00 UTC and ends next month", () => {
    expect(windowStartIso("month", friday)).toBe("2026-12-01T00:00:00.000Z");
    expect(windowEndIso("month", friday)).toBe("2027-01-01T00:00:00.000Z");
    expect(formatUtcReset(windowEndIso("month", friday))).toBe("Jan 1, 00:00 UTC");
  });
});

describe("model suffix matching", () => {
  it("matches exact ids and vendor/model suffixes", () => {
    expect(modelMatches("claude-opus-5-5", "claude-opus-5-5")).toBe(true);
    expect(modelMatches("deepseek/deepseek-v4.1-flash", "deepseek-v4.1-flash")).toBe(true);
    expect(modelMatches("meta/muse-ember-1.1:free", "muse-ember-1.1:free")).toBe(true);
    expect(modelMatches("deepseek/deepseek-v4.1-flash", "deepseek-v4.1")).toBe(false);
    expect(modelMatches("xdeepseek-v4.1-flash", "deepseek-v4.1-flash")).toBe(false);
    expect(modelMatches("", "claude")).toBe(false);
  });
});

describe("rule evaluation", () => {
  const now = new Date("2026-12-19T10:00:00Z");

  it("all rules apply with and without provider/model", () => {
    const limits = limitsWith([{ scope: "all", target: "", amount: 5, period: "day" }]);
    const hit = denialForLimits({
      limits,
      usedForKey: usedMap({ "day|all|": 5 }),
      now,
    });
    expect(hit.status).toBe(429);
    expect(hit.message).toBe("Daily limit reached ($5.00). Resets Dec 20, 00:00 UTC.");
    expect(denialForLimits({
      limits,
      usedForKey: usedMap({ "day|all|": 4.99 }),
      now,
    })).toBeNull();
  });

  it("supports multiple periods on all rules", () => {
    const limits = limitsWith([
      { scope: "all", target: "", amount: 3, period: "day" },
      { scope: "all", target: "", amount: 40, period: "month" },
    ]);
    const dayHit = denialForLimits({
      limits,
      usedForKey: usedMap({ "day|all|": 3, "month|all|": 10 }),
      now,
    });
    expect(dayHit.message).toMatch(/Daily limit reached \(\$3\.00\)/);
    const monthHit = denialForLimits({
      limits,
      usedForKey: usedMap({ "day|all|": 1, "month|all|": 40 }),
      now,
    });
    expect(monthHit.message).toBe("Monthly limit reached ($40.00). Resets Jan 1, 00:00 UTC.");
    expect(denialForLimits({
      limits,
      usedForKey: usedMap({ "day|all|": 2.99, "month|all|": 39.99 }),
      now,
    })).toBeNull();
  });

  it("provider rules apply only when the provider is known and matches", () => {
    const limits = limitsWith([{ scope: "provider", target: "claude", amount: 30, period: "month" }]);
    const used = usedMap({ "month|provider|claude": 30 });
    expect(denialForLimits({ limits, usedForKey: used, now })).toBeNull();
    expect(denialForLimits({ limits, usedForKey: used, provider: "codex", now })).toBeNull();
    const hit = denialForLimits({ limits, usedForKey: used, provider: "claude", now });
    expect(hit.status).toBe(429);
    expect(hit.message).toBe("Monthly limit for claude reached ($30.00). Resets Jan 1, 00:00 UTC.");
  });

  it("model rules apply only when the model is known and matches exact or suffix", () => {
    const limits = limitsWith([{ scope: "model", target: "deepseek-v4.1-flash", amount: 5, period: "week" }]);
    const used = usedMap({ "week|model|deepseek-v4.1-flash": 5 });
    expect(denialForLimits({ limits, usedForKey: used, now })).toBeNull();
    expect(denialForLimits({ limits, usedForKey: used, provider: "openrouter", model: "other-model", now })).toBeNull();
    const hit = denialForLimits({
      limits,
      usedForKey: used,
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash",
      now,
    });
    expect(hit.status).toBe(429);
    expect(hit.message).toMatch(/Weekly limit for deepseek-v4\.1-flash reached \(\$5\.00\)/);
  });

  it("blocks when used is at or above the amount", () => {
    const limits = limitsWith([{ scope: "all", target: "", amount: 10, period: "month" }]);
    expect(denialForLimits({ limits, usedForKey: () => 9.999, now })).toBeNull();
    expect(denialForLimits({ limits, usedForKey: () => 10, now }).status).toBe(429);
    expect(denialForLimits({ limits, usedForKey: () => 15, now }).status).toBe(429);
  });
});

describe("blocked and allowOnly restrictions", () => {
  const now = new Date("2026-12-19T10:00:00Z");

  it("blocked providers and models return 403 only when known", () => {
    const limits = limitsWith([], { providers: ["openrouter"], models: ["claude-opus-5-5"] });
    expect(denialForLimits({ limits, usedForKey: () => 0, now })).toBeNull();
    expect(denialForLimits({ limits, usedForKey: () => 0, provider: "claude", now })).toBeNull();
    const blockedProvider = denialForLimits({ limits, usedForKey: () => 0, provider: "openrouter", now });
    expect(blockedProvider.status).toBe(403);
    expect(blockedProvider.message).toBe("Model not allowed for this account");
    expect(denialForLimits({
      limits,
      usedForKey: () => 0,
      provider: "claude",
      model: "anthropic/claude-opus-5-5",
      now,
    }).status).toBe(403);
  });

  it("allowOnly providers and models reject everything else", () => {
    const providerOnly = limitsWith(
      [],
      null,
      { providers: ["claude"], models: [] }
    );
    expect(denialForLimits({ limits: providerOnly, usedForKey: () => 0, provider: "claude", now })).toBeNull();
    expect(denialForLimits({ limits: providerOnly, usedForKey: () => 0, provider: "codex", now }).status).toBe(403);

    const modelOnly = limitsWith(
      [],
      null,
      { providers: [], models: ["gpt-6.3-astra"] }
    );
    expect(denialForLimits({
      limits: modelOnly,
      usedForKey: () => 0,
      provider: "codex",
      model: "gpt-6.3-astra",
      now,
    })).toBeNull();
    expect(denialForLimits({
      limits: modelOnly,
      usedForKey: () => 0,
      provider: "codex",
      model: "gpt-6.3-astra-mini",
      now,
    }).status).toBe(403);
  });

  it("normalizeLimits tolerates missing lists", () => {
    expect(normalizeLimits({ rules: [{ scope: "all", amount: 5, period: "day" }] })).toEqual(
      limitsWith([{ scope: "all", target: "", amount: 5, period: "day" }])
    );
    expect(normalizeLimits(null)).toEqual(limitsWith());
  });
});

describe("parseLimits validation", () => {
  it("returns empty limits for null and empty input", () => {
    expect(parseLimits(null)).toEqual(limitsWith());
    expect(parseLimits("")).toEqual(limitsWith());
  });

  it("parses valid rules and restrictions", () => {
    const parsed = parseLimits({
      rules: [
        { scope: "all", target: "", amount: "10.50", period: "month" },
        { scope: "provider", target: "Claude", amount: 30, period: "month" },
        { scope: "model", target: "deepseek/deepseek-v4.1-flash", amount: 2.5, period: "week" },
      ],
      blocked: { providers: ["OpenRouter", "openrouter"], models: ["m1", "m1"] },
      allowOnly: { providers: ["claude"], models: [] },
    });
    expect(parsed).toEqual({
      rules: [
        { scope: "all", target: "", amount: 10.5, period: "month" },
        { scope: "provider", target: "claude", amount: 30, period: "month" },
        { scope: "model", target: "deepseek/deepseek-v4.1-flash", amount: 2.5, period: "week" },
      ],
      blocked: { providers: ["openrouter"], models: ["m1"] },
      allowOnly: { providers: ["claude"], models: [] },
    });
  });

  it("dedupes identical scope/target/period rules and keeps different periods", () => {
    const parsed = parseLimits({
      rules: [
        { scope: "all", target: "", amount: 3, period: "day" },
        { scope: "all", target: "", amount: 99, period: "day" },
        { scope: "all", target: "", amount: 40, period: "month" },
      ],
    });
    expect(parsed.rules).toEqual([
      { scope: "all", target: "", amount: 3, period: "day" },
      { scope: "all", target: "", amount: 40, period: "month" },
    ]);
  });

  it("rejects bad amounts", () => {
    for (const amount of [0, -1, 100000.01, 1.234, "abc", "0", true, null, ""]) {
      expect(() => parseLimits({
        rules: [{ scope: "all", target: "", amount, period: "month" }],
      })).toThrow();
    }
    expect(() => parseLimits({
      rules: [{ scope: "all", target: "", amount: 100000, period: "month" }],
    })).not.toThrow();
  });

  it("requires targets for provider and model rules", () => {
    expect(() => parseLimits({
      rules: [{ scope: "provider", target: "", amount: 5, period: "month" }],
    })).toThrow(/Target provider is required/);
    expect(() => parseLimits({
      rules: [{ scope: "model", target: "  ", amount: 5, period: "month" }],
    })).toThrow(/Target model is required/);
    expect(() => parseLimits({
      rules: [{ scope: "provider", target: "../bad", amount: 5, period: "month" }],
    })).toThrow(/Invalid provider id/);
  });

  it("validates scope and period enums", () => {
    expect(() => parseLimits({
      rules: [{ scope: "month", target: "", amount: 5, period: "month" }],
    })).toThrow(/scope/i);
    expect(() => parseLimits({
      rules: [{ scope: "all", target: "", amount: 5, period: "year" }],
    })).toThrow(/period/i);
  });

  it("rejects more than 50 rules", () => {
    const rules = Array.from({ length: 51 }, (_, i) => ({
      scope: "model",
      target: `model-${i}`,
      amount: 1,
      period: "month",
    }));
    expect(() => parseLimits({ rules })).toThrow(/At most 50/);
  });

  it("validates blocked and allowOnly lists", () => {
    expect(() => parseLimits({ blocked: { providers: ["bad provider"], models: [] } })).toThrow(/Invalid provider id/);
    expect(() => parseLimits({ blocked: { providers: [], models: ["bad model with space"] } })).toThrow(/Invalid model id/);
    expect(() => parseLimits({ allowOnly: { providers: "claude", models: [] } })).toThrow(/array/i);
  });
});

describe("enforcement through the DB layer", () => {
  const at = new Date("2026-12-19T10:00:00Z");

  beforeEach(() => {
    vi.clearAllMocks();
    clearAccessUsageCache();
    mocks.getApiKeyBySecret.mockResolvedValue({
      id: "k1",
      key: "sk-user",
      isActive: true,
      ownerUserId: "u1",
    });
    mocks.getUserById.mockResolvedValue({
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([{ scope: "all", target: "", amount: 50, period: "month" }]),
    });
    mocks.listKeySecretsForUser.mockResolvedValue(["sk-user", "sk-old"]);
    mocks.sumCostForKeys.mockResolvedValue(10);
    mocks.spendBreakdownForKeys.mockResolvedValue({ byProvider: [], byModel: [] });
  });

  it("returns null for a legacy key without owner", async () => {
    mocks.getApiKeyBySecret.mockResolvedValue({ id: "k0", key: "sk-legacy", isActive: true, ownerUserId: null });
    expect(await accessDenialForSecret("sk-legacy")).toBeNull();
    expect(mocks.getUserById).not.toHaveBeenCalled();
  });

  it("returns null for an inactive or unknown key", async () => {
    mocks.getApiKeyBySecret.mockResolvedValue({ id: "k0", isActive: false, ownerUserId: "u1" });
    expect(await accessDenialForSecret("sk-off")).toBeNull();
    mocks.getApiKeyBySecret.mockResolvedValue(null);
    expect(await accessDenialForSecret("sk-unknown")).toBeNull();
  });

  it("returns 403 for a disabled account", async () => {
    mocks.getUserById.mockResolvedValue({ id: "u1", role: "user", isActive: false, limits: limitsWith() });
    const denial = await accessDenialForSecret("sk-user", { now: at });
    expect(denial).toEqual({ status: 403, message: "Account disabled" });
  });

  it("returns 429 when an all rule is reached", async () => {
    mocks.sumCostForKeys.mockResolvedValue(50);
    const denial = await accessDenialForSecret("sk-user", { now: at });
    expect(denial.status).toBe(429);
    expect(denial.message).toBe("Monthly limit reached ($50.00). Resets Jan 1, 00:00 UTC.");
    expect(mocks.listKeySecretsForUser).toHaveBeenCalledWith("u1");
    expect(mocks.sumCostForKeys).toHaveBeenCalledWith(["sk-user", "sk-old"], "2026-12-01T00:00:00.000Z", {});
  });

  it("checks provider rules only in the model-aware phase", async () => {
    mocks.getUserById.mockResolvedValue({
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([{ scope: "provider", target: "claude", amount: 30, period: "month" }]),
    });
    mocks.sumCostForKeys.mockResolvedValue(30);
    expect(await accessDenialForSecret("sk-user", { now: at })).toBeNull();
    expect(mocks.sumCostForKeys).not.toHaveBeenCalled();
    const denial = await accessDenialForSecret("sk-user", { provider: "claude", model: "claude-opus-5-5", now: at });
    expect(denial.status).toBe(429);
    expect(denial.message).toBe("Monthly limit for claude reached ($30.00). Resets Jan 1, 00:00 UTC.");
    expect(mocks.sumCostForKeys).toHaveBeenCalledWith(
      ["sk-user", "sk-old"],
      "2026-12-01T00:00:00.000Z",
      { provider: "claude" }
    );
  });

  it("checks model rules with suffix matching in SQL filter", async () => {
    mocks.getUserById.mockResolvedValue({
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([{ scope: "model", target: "deepseek-v4.1-flash", amount: 5, period: "week" }]),
    });
    mocks.sumCostForKeys.mockResolvedValue(5);
    const denial = await accessDenialForSecret("sk-user", {
      provider: "openai-compatible-chat-x",
      model: "deepseek/deepseek-v4.1-flash",
      now: at,
    });
    expect(denial.status).toBe(429);
    expect(mocks.sumCostForKeys).toHaveBeenCalledWith(
      ["sk-user", "sk-old"],
      "2026-12-14T00:00:00.000Z",
      { model: "deepseek-v4.1-flash" }
    );
  });

  it("returns 403 for blocked or non-allowed provider without querying usage", async () => {
    mocks.getUserById.mockResolvedValue({
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([], { providers: ["openrouter"], models: [] }),
    });
    const denial = await accessDenialForSecret("sk-user", { provider: "openrouter", model: "meta/muse", now: at });
    expect(denial).toEqual({ status: 403, message: "Model not allowed for this account" });
    expect(mocks.sumCostForKeys).not.toHaveBeenCalled();

    mocks.getUserById.mockResolvedValue({
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([], null, { providers: ["claude"], models: [] }),
    });
    const allowDenial = await accessDenialForSecret("sk-user", { provider: "codex", model: "gpt-6.3-astra", now: at });
    expect(allowDenial.status).toBe(403);
  });

  it("caches usage sums for 15 seconds", async () => {
    mocks.getUserById.mockResolvedValue({
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([{ scope: "all", target: "", amount: 100, period: "month" }]),
    });
    mocks.sumCostForKeys.mockResolvedValue(5);
    expect(await accessDenialForSecret("sk-user", { now: at })).toBeNull();
    expect(await accessDenialForSecret("sk-user", { now: new Date(at.getTime() + 10000) })).toBeNull();
    expect(mocks.sumCostForKeys).toHaveBeenCalledTimes(1);
    expect(await accessDenialForSecret("sk-user", { now: new Date(at.getTime() + 20000) })).toBeNull();
    expect(mocks.sumCostForKeys).toHaveBeenCalledTimes(2);
  });

  it("builds a snapshot with rule usage, spend totals and top providers/models", async () => {
    mocks.sumCostForKeys.mockImplementation(async (_keys, _since, filter) => {
      if (filter?.provider) return 12;
      if (filter?.model) return 4;
      return 20;
    });
    mocks.spendBreakdownForKeys.mockResolvedValue({
      byProvider: [{ provider: "claude", cost: 15.5 }],
      byModel: [{ provider: "claude", model: "claude-opus-5-5", cost: 14 }],
    });
    const user = {
      id: "u1",
      role: "user",
      isActive: true,
      limits: limitsWith([
        { scope: "all", target: "", amount: 40, period: "month" },
        { scope: "provider", target: "claude", amount: 30, period: "month" },
      ]),
    };
    const snap = await usageSnapshotForUser(user, { now: at });
    expect(snap.spend).toEqual({ today: 20, week: 20, month: 20 });
    expect(snap.rules[0]).toMatchObject({
      scope: "all",
      target: "",
      amount: 40,
      used: 20,
      remaining: 20,
      pct: 50,
      resetsAt: "2027-01-01T00:00:00.000Z",
    });
    expect(snap.rules[1]).toMatchObject({
      scope: "provider",
      target: "claude",
      amount: 30,
      used: 12,
      remaining: 18,
      pct: 40,
    });
    expect(snap.byProvider).toEqual([{ provider: "claude", cost: 15.5 }]);
    expect(snap.byModel).toEqual([{ provider: "claude", model: "claude-opus-5-5", cost: 14 }]);
    expect(snap.blocked).toEqual({ providers: [], models: [] });
  });
});
