import { describe, expect, it } from "vitest";
import {
  tokenBuckets,
  actualCost,
  cacheSavings,
  rewriteSavings,
  compressionSavings,
  aggregateInsights,
  bareModel,
} from "../../src/lib/insights/compute.js";
import { calculateCostFromTokens, getPricingForModel } from "../../open-sse/providers/pricing.js";
import { buildSavingsContext, effortLabel, RTK_BYTES_PER_TOKEN } from "../../open-sse/handlers/chatCore/savingsContext.js";

const OPUS55 = { input: 4, output: 20, cached: 0.2, cache_creation: 5 };
const OPUS5 = { input: 5, output: 25, cached: 0.5, cache_creation: 6.25 };

// Real row shape from production usageHistory.tokens.
const TOKENS = {
  prompt_tokens: 446515,
  completion_tokens: 491,
  cached_tokens: 444845,
  cache_creation_input_tokens: 1666,
};

const close = (a, b) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

describe("tokenBuckets", () => {
  it("splits cache-inclusive prompt tokens into disjoint buckets", () => {
    const b = tokenBuckets(TOKENS);
    expect(b).toEqual({ prompt: 446515, cacheRead: 444845, cacheWrite: 1666, uncached: 4, output: 491 });
    expect(b.uncached + b.cacheRead + b.cacheWrite).toBe(b.prompt);
  });

  it("never goes negative on inconsistent provider data", () => {
    expect(tokenBuckets({ prompt_tokens: 10, cached_tokens: 50 }).uncached).toBe(0);
  });

  it("accepts the anthropic field names", () => {
    const b = tokenBuckets({ input_tokens: 100, cache_read_input_tokens: 60, output_tokens: 7 });
    expect(b).toMatchObject({ prompt: 100, cacheRead: 60, uncached: 40, output: 7 });
  });

  it("handles missing or garbage input", () => {
    expect(tokenBuckets(null)).toEqual({ prompt: 0, cacheRead: 0, cacheWrite: 0, uncached: 0, output: 0 });
    expect(tokenBuckets({ prompt_tokens: "abc", completion_tokens: -5 }).output).toBe(0);
  });
});

describe("actualCost", () => {
  it("matches the router's own cost function exactly", () => {
    close(actualCost(tokenBuckets(TOKENS), OPUS55), calculateCostFromTokens(TOKENS, OPUS55));
  });

  it("is zero without pricing", () => {
    expect(actualCost(tokenBuckets(TOKENS), null)).toBe(0);
  });
});

describe("cacheSavings", () => {
  it("credits reads at (input - cached) and charges the write premium", () => {
    const b = { cacheRead: 1_000_000, cacheWrite: 1_000_000, uncached: 0, output: 0 };
    // read: 1M * (4 - 0.2) = 3.8 ; write premium: 1M * (5 - 4) = 1.0
    close(cacheSavings(b, OPUS55), 2.8);
  });

  it("equals the gap between no-cache cost and actual cost", () => {
    const b = tokenBuckets(TOKENS);
    const noCache = ((b.uncached + b.cacheRead + b.cacheWrite) * OPUS55.input + b.output * OPUS55.output) / 1e6;
    close(cacheSavings(b, OPUS55), noCache - actualCost(b, OPUS55));
  });

  it("falls back to the input rate when cache prices are missing", () => {
    expect(cacheSavings({ cacheRead: 1e6, cacheWrite: 0 }, { input: 3, output: 15 })).toBe(0);
  });
});

describe("rewriteSavings", () => {
  it("is positive when a rule moves traffic onto a cheaper model", () => {
    const b = tokenBuckets(TOKENS);
    const saved = rewriteSavings(b, OPUS5, OPUS55);
    expect(saved).toBeGreaterThan(0);
    close(saved, actualCost(b, OPUS5) - actualCost(b, OPUS55));
  });

  it("goes negative when a rule moves traffic onto a pricier model", () => {
    expect(rewriteSavings(tokenBuckets(TOKENS), OPUS55, OPUS5)).toBeLessThan(0);
  });

  it("is zero when a price is unknown", () => {
    expect(rewriteSavings(tokenBuckets(TOKENS), null, OPUS55)).toBe(0);
  });
});

describe("compressionSavings", () => {
  it("prices RTK bytes as estimated tokens at the input rate", () => {
    const r = compressionSavings({ rtkBytesSaved: 4_000_000 }, OPUS55);
    expect(r.rtkTokensEst).toBe(4_000_000 / RTK_BYTES_PER_TOKEN);
    close(r.rtk, (1_000_000 * 4) / 1e6);
  });

  it("prices headroom tokens directly", () => {
    close(compressionSavings({ headroomTokensSaved: 500_000 }, OPUS55).headroom, 2);
  });
});

describe("buildSavingsContext", () => {
  it("records only measured facts", () => {
    const ctx = buildSavingsContext({
      rtkStats: { bytesBefore: 1000, bytesAfter: 400, hits: [{}, {}] },
      headroomStats: { tokens_saved: 120 },
      headroomPhantom: false,
      savers: ["rtk", "caveman", "caveman", ""],
      effort: "high",
      rule: "claude-opus-5",
    });
    expect(ctx).toEqual({
      rtkBytesSaved: 600,
      rtkHits: 2,
      headroomTokensSaved: 120,
      savers: ["rtk", "caveman"],
      effort: "high",
      rule: "claude-opus-5",
    });
  });

  it("drops phantom headroom savings", () => {
    expect(buildSavingsContext({ headroomStats: { tokens_saved: 999 }, headroomPhantom: true })).toBeNull();
  });

  it("ignores RTK runs that saved nothing", () => {
    expect(buildSavingsContext({ rtkStats: { bytesBefore: 100, bytesAfter: 100, hits: [] } })).toBeNull();
  });

  it("returns null when there is nothing to record", () => {
    expect(buildSavingsContext({})).toBeNull();
    expect(buildSavingsContext()).toBeNull();
  });
});

describe("effortLabel", () => {
  it("normalizes the thinking intent shapes", () => {
    expect(effortLabel({ mode: "level", level: "xhigh" })).toBe("xhigh");
    expect(effortLabel({ mode: "budget", budget: 8192 })).toBe("budget:8192");
    expect(effortLabel({ mode: "none" })).toBe("none");
    expect(effortLabel(null)).toBeNull();
  });
});

describe("bareModel", () => {
  it("strips provider prefix and thinking suffix", () => {
    expect(bareModel("cc/claude-opus-5(high)")).toBe("claude-opus-5");
    expect(bareModel("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(bareModel("9router/cc/claude-fable-5-2")).toBe("claude-fable-5-2");
  });
});

describe("aggregateInsights", () => {
  const price = (provider, model) => getPricingForModel(provider, model);
  const rows = [
    {
      timestamp: "2026-11-21T07:30:00.000Z", provider: "claude", model: "claude-opus-5-5", endpoint: "/v1/v1/messages",
      tokens: TOKENS,
      meta: { requestedModel: "claude-opus-5", routedModel: "claude-opus-5-5", savings: { rule: "claude-opus-5", savers: ["rtk", "caveman"] } },
    },
    {
      timestamp: "2026-11-21T08:10:00.000Z", provider: "claude", model: "claude-opus-5-5", endpoint: "/v1/chat/completions",
      tokens: { prompt_tokens: 1000, completion_tokens: 100 },
      meta: { requestedModel: "claude-opus-5-5", routedModel: "claude-opus-5-5" },
    },
    {
      timestamp: "2026-11-20T12:00:00.000Z", provider: "mystery", model: "no-such-model-xyz",
      tokens: { prompt_tokens: 10, completion_tokens: 1 }, meta: {},
    },
  ];

  it("totals cost, cache savings and rewrite savings consistently", () => {
    const r = aggregateInsights(rows, price);
    expect(r.totals.requests).toBe(3);
    expect(r.totals.unpriced).toBe(1);
    expect(r.totals.saved.rewrite).toBeGreaterThan(0);
    close(r.totals.saved.total, r.totals.saved.cache + r.totals.saved.rewrite + r.totals.saved.rtk + r.totals.saved.headroom);
    close(r.totals.cost.withoutSavers, r.totals.cost.actual + r.totals.saved.total);
  });

  it("buckets by day and sorts the series", () => {
    expect(aggregateInsights(rows, price).series.map((s) => s.key)).toEqual(["2026-11-20", "2026-11-21"]);
  });

  it("buckets by hour on request", () => {
    expect(aggregateInsights(rows, price, { bucket: "hour" }).series.map((s) => s.key))
      .toEqual(["2026-11-20T12:00", "2026-11-21T07:00", "2026-11-21T08:00"]);
  });

  it("lists rewrites and counts rule hits", () => {
    const r = aggregateInsights(rows, price);
    const rw = r.rewrites.find((x) => x.requested === "claude-opus-5");
    expect(rw).toMatchObject({ routed: "claude-opus-5-5", rewritten: true, rule: "claude-opus-5", source: "rule", requests: 1 });
    expect(r.rewrites.find((x) => x.requested === "claude-opus-5-5")).toMatchObject({ rewritten: false, source: "direct" });
    expect(r.rules).toEqual([expect.objectContaining({ rule: "claude-opus-5", requests: 1 })]);
  });

  it("credits only rule rewrites, not the old built-in remap or combos", () => {
    const legacy = [
      {
        timestamp: "2026-11-20T10:00:00.000Z", provider: "claude", model: "claude-opus-5",
        tokens: { prompt_tokens: 100000, completion_tokens: 1000 },
        meta: { requestedModel: "claude-opus-5-5", routedModel: "claude-opus-5" },
      },
      {
        timestamp: "2026-11-20T10:05:00.000Z", provider: "claude", model: "claude-opus-5-5",
        tokens: { prompt_tokens: 100000, completion_tokens: 1000 },
        meta: { requestedModel: "coding-claude", routedModel: "claude-opus-5-5" },
      },
    ];
    const r = aggregateInsights(legacy, price);
    expect(r.totals.saved.rewrite).toBe(0);
    expect(r.rewrites.find((x) => x.requested === "claude-opus-5-5").source).toBe("built-in");
    expect(r.rewrites.find((x) => x.requested === "coding-claude").source).toBe("combo");
  });

  it("groups endpoints by API shape", () => {
    const keys = aggregateInsights(rows, price).byEndpoint.map((e) => e.key).sort();
    expect(keys).toEqual(["/v1/chat/completions", "/v1/messages", "unknown"]);
  });

  it("counts savers per request", () => {
    expect(aggregateInsights(rows, price).totals.savers).toEqual({ rtk: 1, caveman: 1 });
  });

  it("reports the cache hit rate over all prompt tokens", () => {
    const r = aggregateInsights(rows.slice(0, 1), price);
    close(r.totals.cacheHitRate, 444845 / 446515);
  });

  it("bills fast rows like the booked cost and scales every amount, not the tokens", () => {
    const [standard] = rows;
    const priced = (row) => aggregateInsights([row], price).totals;
    const base = priced(standard);
    const fast = priced({ ...standard, speed: "fast" });
    close(fast.cost.actual, calculateCostFromTokens({ ...TOKENS, speed: "fast" }, price("claude", "claude-opus-5-5")));
    for (const key of ["cache", "rewrite", "total"]) close(fast.saved[key], 2 * base.saved[key]);
    expect(fast.tokens).toEqual(base.tokens);
    expect(priced({ ...standard, tokens: { ...TOKENS, speed: "fast" } })).toEqual(fast);
    expect(priced({ ...standard, speed: "" })).toEqual(base);
  });

  it("applies the fast factor on top of time-of-day prices", () => {
    const peak = { input: 2, output: 8, peak: { timezone: "UTC", windows: [{ days: [1, 2, 3, 4, 5, 6, 7], start: "06:00", end: "10:00" }], rates: { input: 4, output: 16 } } };
    const row = { provider: "p", model: "m", timestamp: "2026-11-21T07:00:00.000Z", tokens: { prompt_tokens: 1e6, completion_tokens: 0, speed: "fast" } };
    close(aggregateInsights([row], () => peak).totals.cost.actual, 8);
    close(aggregateInsights([{ ...row, timestamp: "2026-11-21T12:00:00.000Z" }], () => peak).totals.cost.actual, 4);
  });

  it("is empty but well-formed for no rows", () => {
    const r = aggregateInsights([], price);
    expect(r.totals.requests).toBe(0);
    expect(r.totals.cacheHitRate).toBe(0);
    expect(r.series).toEqual([]);
  });
});
