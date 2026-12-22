import { describe, it, expect } from "vitest";
import {
  PERIODS,
  PERIOD_MS,
  BUCKET_MS,
  ROLLUP_BUCKET_MS,
  rollupKey,
  rollupKeyToMs,
  rollupSyncWindow,
  rollupChunkEnd,
  aggregateRollupSeries,
  ALL_HISTORY_MS,
  resolveWindow,
  bucketKey,
  bucketKeysBetween,
  maskApiKey,
  aggregateProviderInsights,
  deltaPct,
  withDeltas,
  paginate,
  errorRateOf,
  tokensOf,
  shareOf,
} from "@/lib/db/repos/providerInsights.js";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Fixed "now": 2026-12-20T18:07:30.000Z (a Sunday, UTC).
const NOW = Date.parse("2026-12-20T18:07:30.000Z");

function iso(ms) {
  return new Date(ms).toISOString();
}

function row(overrides = {}) {
  return {
    timestamp: iso(NOW - 10 * MIN),
    provider: "claude",
    connectionId: "conn-a",
    apiKey: "sk-0123456789abcdef-aaaaaaaaaaaaaaaaaaaaaaaa-1111aaaa",
    model: "claude-opus-5",
    status: "ok",
    promptTokens: 100,
    completionTokens: 20,
    cachedTokens: 40,
    cost: 0.5,
    clientTool: "claude",
    clientIp: "203.0.113.10",
    latencyMs: 1200,
    ...overrides,
  };
}

const NAMES = {
  connectionNames: {
    "conn-a": { name: "Main", email: "main@example.test" },
    "conn-b": { name: "Backup", email: null },
  },
  providerNames: {
    "openai-compatible-chat-11111111-2222-4333-8444-555555555555": "OpenScale",
  },
  keyNames: {
    "sk-0123456789abcdef-aaaaaaaaaaaaaaaaaaaaaaaa-1111aaaa": { name: "alice" },
    "sk-0123456789abcdef-bbbbbb-2222bbbb": { name: "bob" },
  },
};

describe("provider insights windows and buckets", () => {
  it("resolves the current and previous equal period per range", () => {
    expect(PERIODS).toEqual(["24h", "7d", "30d", "90d", "all"]);
    for (const p of PERIODS) {
      const win = resolveWindow(p, NOW);
      const span = win.end - win.start;
      expect(span).toBe(win.start - win.prevStart);
      expect(win.end).toBe(NOW);
      expect(win.bucketMs).toBe(BUCKET_MS[p]);
      expect(win.bucketCount).toBe(Math.ceil(span / win.bucketMs));
    }
    expect(resolveWindow("24h", NOW).bucketMs).toBe(ROLLUP_BUCKET_MS);
    expect(resolveWindow("7d", NOW).bucketMs).toBe(HOUR);
    expect(resolveWindow("30d", NOW).bucketMs).toBe(DAY);
    expect(resolveWindow("all", NOW).span).toBe(ALL_HISTORY_MS);
    expect(resolveWindow("nope", NOW).period).toBe("7d");
  });

  it("buckets downward to the range width and lists the axis keys", () => {
    expect(bucketKey(NOW, 5 * MIN)).toBe(Date.parse("2026-12-20T18:05:00.000Z"));
    expect(bucketKey(NOW, HOUR)).toBe(Date.parse("2026-12-20T18:00:00.000Z"));
    expect(bucketKey(NOW, DAY)).toBe(Date.parse("2026-12-20T00:00:00.000Z"));

    const keys = bucketKeysBetween(NOW - 2 * HOUR - 1, NOW, HOUR);
    expect(keys).toEqual([
      Date.parse("2026-12-20T16:00:00.000Z"),
      Date.parse("2026-12-20T17:00:00.000Z"),
      Date.parse("2026-12-20T18:00:00.000Z"),
    ]);
  });

  it("masks API keys without exposing the middle", () => {
    expect(maskApiKey("sk-0123456789abcdef-aaaaaaaaaaaaaaaaaaaaaaaa-1111aaaa")).toBe("sk-01234***aaaa");
    expect(maskApiKey("short-key")).toBe("s***");
    expect(maskApiKey("")).toBeNull();
    expect(maskApiKey(null)).toBeNull();
  });
});

describe("provider insights aggregation", () => {
  const rows = [
    // current period, claude / conn-a, key alice, tool claude
    row({ timestamp: iso(NOW - 10 * MIN), promptTokens: 1000, completionTokens: 100, cachedTokens: 400, cost: 1.0 }),
    row({ timestamp: iso(NOW - 5 * MIN), promptTokens: 500, completionTokens: 50, cachedTokens: 0, cost: 0.25, model: "claude-opus-5" }),
    // error row
    row({ timestamp: iso(NOW - 4 * MIN), status: "error", promptTokens: 0, completionTokens: 0, cost: 0, clientTool: null, clientIp: null, model: "claude-opus-5" }),
    // claude / conn-b
    row({ timestamp: iso(NOW - 3 * DAY), connectionId: "conn-b", promptTokens: 2000, completionTokens: 200, cachedTokens: 1000, cost: 2.0, clientIp: "203.0.113.11", apiKey: "sk-0123456789abcdef-bbbbbb-2222bbbb" }),
    // open positive-compatible node provider (named via providerNames) with codex tool
    row({ timestamp: iso(NOW - 2 * HOUR), provider: "openai-compatible-chat-11111111-2222-4333-8444-555555555555", connectionId: "conn-c", apiKey: null, model: "deepseek/deepseek-v4.1-flash", promptTokens: 4000, completionTokens: 400, cachedTokens: 3000, cost: 0.1, clientTool: "codex", clientIp: "203.0.113.254" }),
    // previous 7d period, claude / conn-a
    row({ timestamp: iso(NOW - 8 * DAY), promptTokens: 200, completionTokens: 20, cost: 0.1 }),
    // older than previous period (ignored)
    row({ timestamp: iso(NOW - 20 * DAY), promptTokens: 9999, completionTokens: 999, cost: 99 }),
    // invalid timestamp ignored
    row({ timestamp: "not-a-date", promptTokens: 12345 }),
  ];

  const result = aggregateProviderInsights(rows, { period: "7d", nowMs: NOW, ...NAMES });

  it("sums totals for the current period and the previous one", () => {
    // current: 3 claude/conn-a rows (1 token row: 1000+100, 1 token row: 500+50, 1 error row)
    // + conn-b 2000+200 + openai-compatible 4000+400 = 15150 prompt, 750 completion
    expect(result.totals.requests).toBe(5);
    expect(result.totals.promptTokens).toBe(1000 + 500 + 0 + 2000 + 4000);
    expect(result.totals.completionTokens).toBe(100 + 50 + 0 + 200 + 400);
    expect(result.totals.cachedTokens).toBe(400 + 0 + 40 + 1000 + 3000);
    expect(result.totals.cost).toBeCloseTo(1.0 + 0.25 + 2.0 + 0.1, 6);
    expect(result.totals.errors).toBe(1);
    expect(result.totals.errorRate).toBeCloseTo(1 / 5, 6);
    expect(result.totals.tokens).toBe(result.totals.promptTokens + result.totals.completionTokens);
    expect(result.totals.previous.requests).toBe(1);
    expect(result.totals.previous.tokens).toBe(220);
    expect(result.totals.previous.cost).toBeCloseTo(0.1, 6);
  });

  it("rolls providers up with accounts, shares and last used", () => {
    const claude = result.providers.find((p) => p.id === "claude");
    expect(claude.displayName).toBe("claude");
    expect(claude.requests).toBe(4);
    expect(claude.tokens).toBe(1000 + 100 + 500 + 50 + 0 + 0 + 2000 + 200);
    expect(claude.errors).toBe(1);
    expect(claude.errorRate).toBeCloseTo(0.25, 6);
    expect(claude.share).toBeCloseTo(claude.tokens / result.totals.tokens, 6);
    expect(claude.shareBy.requests).toBeCloseTo(4 / 5, 6);
    expect(claude.lastUsedAt).toBe(iso(NOW - 4 * MIN));

    expect(claude.connections.map((c) => c.id)).toEqual(["conn-b", "conn-a"]);
    const connA = claude.connections[1];
    expect(connA.name).toBe("Main");
    expect(connA.email).toBe("main@example.test");
    expect(connA.requests).toBe(3);
    expect(connA.cost).toBeCloseTo(1.25, 6);
    expect(connA.share).toBeCloseTo(connA.tokens / result.totals.tokens, 6);
    expect(connA.lastUsedAt).toBe(iso(NOW - 4 * MIN));
    expect(claude.connections[0].name).toBe("Backup");
    expect(claude.connections[0].requests).toBe(1);

    const nodeProvider = result.providers.find((p) => p.id.startsWith("openai-compatible-chat-"));
    expect(nodeProvider.displayName).toBe("OpenScale");
    expect(nodeProvider.connections[0].name).toBe("conn-c");
  });

  it("builds the stacked series per provider with every bucket present", () => {
    const win = resolveWindow("7d", NOW);
    expect(result.series).toHaveLength(win.pointCount);
    const withTokens = result.series.filter((p) => p.tokens > 0);
    expect(withTokens.length).toBeGreaterThan(0);
    for (const point of result.series) {
      const sum = Object.values(point.bySeries).reduce((s, v) => s + v.tokens, 0);
      expect(sum).toBe(point.tokens);
    }
    const lastHour = result.series.find((p) => p.t === iso(Date.parse("2026-12-20T18:00:00.000Z")));
    expect(lastHour.bySeries.claude.tokens).toBe(500 + 50);
    expect(lastHour.bySeries.claude.requests).toBe(2);
    expect(lastHour.errors).toBe(1);
    expect(result.seriesInfo.map((s) => s.key)).toEqual(["claude", "openai-compatible-chat-11111111-2222-4333-8444-555555555555"]);

    // sparkline has the same bucket count as the series
    expect(result.providers[0].sparkline).toHaveLength(win.pointCount);
    const sparkSum = result.providers[0].sparkline.reduce((s, p) => s + p.tokens, 0);
    expect(sparkSum).toBe(result.providers[0].tokens);
  });

  it("does not expose consumers or recent rows when unfiltered", () => {
    expect(result.consumers).toBeUndefined();
    expect(result.heatmap).toBeUndefined();
    expect(result.recent).toBeUndefined();
  });

  it("opens the who section when filtered by connection", () => {
    const scoped = aggregateProviderInsights(rows, { period: "7d", nowMs: NOW, connectionId: "conn-a", ...NAMES });
    expect(scoped.totals.requests).toBe(3);
    expect(scoped.totals.previous.requests).toBe(1);
    expect(scoped.providers).toHaveLength(1);
    expect(scoped.series).toHaveLength(resolveWindow("7d", NOW).pointCount);

    const { consumers, heatmap, recent } = scoped;
    expect(consumers.keys).toHaveLength(1);
    expect(consumers.keys[0].name).toBe("alice");
    expect(consumers.keys[0].masked).toBe("sk-01234***aaaa");
    expect(consumers.keys[0].tokens).toBe(1650);
    expect(consumers.keys[0].share).toBeCloseTo(1, 6);
    expect(consumers.tools.map((t) => t.id)).toEqual(["claude"]);
    expect(consumers.ips.map((t) => t.id)).toEqual(["203.0.113.10"]);
    expect(consumers.models.map((t) => t.id)).toEqual(["claude-opus-5"]);
    expect(consumers.models[0].requests).toBe(3);

    expect(heatmap).toHaveLength(7 * 24);
    // Sunday 2026-12-20, 18:00 UTC -> index 0*24 + 18; 18:05 and 18:02 -> 18:00 bucket
    expect(heatmap[17]).toBe(1);
    expect(heatmap[18]).toBe(2);
    expect(heatmap.reduce((s, v) => s + v, 0)).toBe(3);

    expect(recent).toHaveLength(3);
    expect(recent[0].timestamp).toBe(iso(NOW - 4 * MIN));
    expect(recent[0].status).toBe("error");
    expect(recent[0].keyName).toBe("alice");
    expect(recent[0].latencyMs).toBe(1200);
    expect(recent[0].cachedTokens).toBe(40);
    // never includes the full key
    expect(JSON.stringify(scoped)).not.toContain("sk-0123456789abcdef-aaaaaaaaaaaaaaaaaaaaaaaa-1111aaaa");
  });

  it("opens the who section when filtered by provider", () => {
    const scoped = aggregateProviderInsights(rows, { period: "7d", nowMs: NOW, provider: "claude", ...NAMES });
    expect(scoped.totals.requests).toBe(4);
    expect(scoped.providers).toHaveLength(1);
    expect(scoped.consumers.keys.map((k) => k.name).sort()).toEqual(["alice", "bob"]);
    const keys = scoped.seriesInfo.map((s) => s.key);
    expect(keys).toEqual(["conn-a", "conn-b"]);
    expect(scoped.seriesInfo.find((s) => s.key === "conn-a").name).toBe("Main");
  });

  it("returns empty aggregates for no rows without throwing", () => {
    const empty = aggregateProviderInsights([], { period: "24h", nowMs: NOW, ...NAMES });
    expect(empty.totals.requests).toBe(0);
    expect(empty.totals.errorRate).toBe(0);
    expect(empty.providers).toEqual([]);
    expect(empty.series).toHaveLength(resolveWindow("24h", NOW).pointCount);
  });

  it("limits the recent list to the requested size, newest first", () => {
    const many = Array.from({ length: 80 }, (_, i) => row({ timestamp: iso(NOW - i * MIN), connectionId: "conn-a" }));
    const scoped = aggregateProviderInsights(many, { period: "24h", nowMs: NOW, connectionId: "conn-a", recentLimit: 50, ...NAMES });
    expect(scoped.recent).toHaveLength(50);
    expect(scoped.recent[0].timestamp).toBe(iso(NOW));
    expect(scoped.recent[49].timestamp).toBe(iso(NOW - 49 * MIN));
  });
});

describe("deltas, pagination and helpers", () => {
  it("computes delta percentages only against a positive previous value", () => {
    expect(deltaPct(150, 100)).toBeCloseTo(50, 6);
    expect(deltaPct(50, 100)).toBeCloseTo(-50, 6);
    expect(deltaPct(10, 0)).toBeNull();
    expect(deltaPct(0, 0)).toBeNull();
    expect(deltaPct(NaN, 100)).toBeNull();
    expect(deltaPct(10, -5)).toBeNull();

    const t = withDeltas({ requests: 10, promptTokens: 60, completionTokens: 40, cost: 2, errors: 1, previous: { requests: 5, promptTokens: 30, completionTokens: 20, cost: 1, errors: 1 } });
    expect(t.deltas.requests).toBeCloseTo(100, 6);
    expect(t.deltas.tokens).toBeCloseTo(100, 6);
    expect(t.deltas.cost).toBeCloseTo(100, 6);
    expect(t.deltas.errorRate).toBeCloseTo(-50, 6);
  });

  it("paginates the recent list with the allowed page sizes", () => {
    const items = Array.from({ length: 60 }, (_, i) => i);
    const page = paginate(items, 2, 25);
    expect(page.items).toEqual(items.slice(25, 50));
    expect(page).toMatchObject({ page: 2, pageSize: 25, total: 60, totalPages: 3 });

    expect(paginate(items, 99, 25).page).toBe(3);
    expect(paginate(items, 1, 7).pageSize).toBe(25);
    expect(paginate([], 1, 10)).toMatchObject({ items: [], total: 0, totalPages: 1 });
  });

  it("keeps the small metric helpers consistent", () => {
    expect(tokensOf({ promptTokens: 3, completionTokens: 4 })).toBe(7);
    expect(errorRateOf({ requests: 0, errors: 0 })).toBe(0);
    expect(errorRateOf({ requests: 4, errors: 1 })).toBe(0.25);
    expect(shareOf(5, 20)).toBe(0.25);
    expect(shareOf(5, 0)).toBe(0);
    expect(PERIOD_MS["24h"]).toBe(24 * HOUR);
  });
});


describe("provider insights rollup windows and series", () => {
  it("round-trips the exact 10-minute SQL key as a UTC timestamp", () => {
    expect(ROLLUP_BUCKET_MS).toBe(10 * MIN);
    expect(rollupKey(NOW)).toBe("2026-12-20T18:00");
    const nearMidnight = Date.parse("2026-12-20T23:59:59.999Z");
    expect(rollupKey(nearMidnight)).toBe("2026-12-20T23:50");
    expect(rollupKeyToMs(rollupKey(nearMidnight))).toBe(Date.parse("2026-12-20T23:50:00.000Z"));
    expect(rollupKey(nearMidnight + 1)).toBe("2026-12-21T00:00");
  });

  it("aligns both sync bounds and includes the late-arrival window", () => {
    const expected = { fromMs: Date.parse("2026-12-20T17:50:00.000Z"), toMs: Date.parse("2026-12-20T18:10:00.000Z") };
    expect(rollupSyncWindow(NOW)).toEqual(expected);
    expect(rollupSyncWindow(NOW, NOW - MIN)).toEqual(expected);
    expect(rollupSyncWindow(Date.parse("2026-12-20T18:10:00.000Z")).toMs).toBe(Date.parse("2026-12-20T18:20:00.000Z"));
  });

  it("starts catch-up from the earlier persisted high-water bucket", () => {
    const last = Date.parse("2026-12-20T14:40:00.000Z");
    expect(rollupSyncWindow(NOW, last)).toEqual({ fromMs: last, toMs: Date.parse("2026-12-20T18:10:00.000Z") });
  });

  it("ends a chunk before the next row's bucket instead of splitting it", () => {
    const from = Date.parse("2026-12-20T14:40:00.000Z");
    const to = Date.parse("2026-12-20T18:10:00.000Z");
    const boundary = Date.parse("2026-12-20T16:30:00.000Z");
    expect(rollupChunkEnd(from, to, "2026-12-20T16:34:12.345Z")).toBe(boundary);
    expect(rollupChunkEnd(from, to, iso(boundary))).toBe(boundary);
    expect(rollupChunkEnd(boundary, to, null)).toBe(to);
  });

  it("always advances a complete bucket even when a batch contains identical timestamps", () => {
    const from = Date.parse("2026-12-20T17:50:00.000Z");
    const to = from + 2 * ROLLUP_BUCKET_MS;
    expect(rollupChunkEnd(from, to, iso(from))).toBe(from + ROLLUP_BUCKET_MS);
    expect(rollupChunkEnd(from, to, iso(from + MIN))).toBe(from + ROLLUP_BUCKET_MS);
  });

  it("maps real rollup keys into hourly series and provider sparklines", () => {
    const rows = [
      { bucket: "2026-12-20T17:30", provider: "a", connectionId: "conn-a", requests: 3, promptTokens: 7, completionTokens: 2, cost: 0.5, errors: 1 },
      { bucket: "2026-12-20T17:50", provider: "a", connectionId: "conn-b", requests: 2, promptTokens: 5, completionTokens: 1, cost: 0.25, errors: 0 },
      { bucket: "2026-12-20T18:00", provider: "b", connectionId: "", requests: 1, promptTokens: 6, completionTokens: 1, cost: 0.125, errors: 0 },
    ];
    const win = resolveWindow("7d", NOW);
    const series = aggregateRollupSeries(rows, { win });
    expect(series.points).toHaveLength(win.pointCount);
    expect(series.points.at(-2)).toMatchObject({ t: "2026-12-20T17:00:00.000Z", requests: 5, tokens: 15, errors: 1, bySeries: { a: { requests: 5, tokens: 15, cost: 0.75 } } });
    expect(series.points.at(-1)).toMatchObject({ t: "2026-12-20T18:00:00.000Z", requests: 1, tokens: 7, bySeries: { b: { requests: 1 } } });
    expect(series.points.reduce((sum, point) => sum + point.requests, 0)).toBe(6);
    expect(series.sparkline("a").reduce((sum, point) => sum + point.requests, 0)).toBe(5);
    expect(series.sparkline("a").at(-2)).toMatchObject({ t: "2026-12-20T17:00:00.000Z", requests: 5, tokens: 15 });
  });
});
