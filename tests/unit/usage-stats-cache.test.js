import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// getUsageStats is shared by every dashboard tab and SSE stream. It used to be
// recomputed per caller on every finished request and pinned the event loop.
let tempDir;
let db;
let usageRepo;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-stats-cache-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  delete global._usageStatsCache;
  db = await import("@/lib/db/index.js");
  await db.initDb();
  usageRepo = await import("@/lib/db/repos/usageRepo.js");
  usageRepo.clearUsageStatsCache();
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.DATA_DIR;
});

const save = (over = {}) => db.saveRequestUsage({
  provider: "openrouter",
  model: "meta/muse-ember-1.1:free",
  connectionId: "c1",
  apiKey: "sk-test-key-1",
  tokens: { prompt_tokens: 10, completion_tokens: 5 },
  endpoint: "/v1/messages",
  status: "ok",
  ...over,
});

describe("usage stats cache", () => {
  it("serves repeated callers from one computation", async () => {
    await save();
    const a = await db.getUsageStats();
    await save();
    const b = await db.getUsageStats();
    expect(b.totalCompletionTokens).toBe(a.totalCompletionTokens);
  });

  it("refreshes after the cache window", async () => {
    await save();
    const a = await db.getUsageStats();
    await save();
    usageRepo.clearUsageStatsCache();
    const b = await db.getUsageStats();
    expect(b.totalCompletionTokens).toBe(a.totalCompletionTokens + 5);
  });

  it("shares one in-flight computation between concurrent callers", async () => {
    await save();
    const [a, b, c] = await Promise.all([db.getUsageStats(), db.getUsageStats(), db.getUsageStats()]);
    expect(a.totalCompletionTokens).toBeGreaterThan(0);
    expect(b.byModel).toBe(a.byModel);
    expect(c.byModel).toBe(a.byModel);
  });

  it("caches each period separately", async () => {
    await save();
    const all = await db.getUsageStats("all");
    const day = await db.getUsageStats("24h");
    expect(all.byModel).not.toBe(day.byModel);
    expect(day.totalCompletionTokens).toBeGreaterThan(0);
  });

  it("keeps the newest lastUsed per key from the grouped overlay", async () => {
    const base = Date.now() - 3 * 60 * 60 * 1000;
    const older = new Date(base).toISOString();
    const newest = new Date(base + 2 * 60 * 60 * 1000).toISOString();
    const model = `overlay-${base}`;
    await save({ model, timestamp: older });
    await save({ model, timestamp: newest });
    await save({ model, timestamp: new Date(base + 60 * 60 * 1000).toISOString() });
    const stats = await db.getUsageStats("all");
    const entry = Object.values(stats.byModel).find((m) => m.rawModel === model);
    expect(entry?.requests).toBe(3);
    expect(entry.lastUsed).toBe(newest);
  });

  it("shows the exact time right after local midnight", async () => {
    const now = new Date();
    const timestamp = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 1).toISOString();
    const model = `midnight-${now.getTime()}`;
    await save({ model, timestamp });
    const stats = await db.getUsageStats("all");
    expect(Object.values(stats.byModel).find((m) => m.rawModel === model)?.lastUsed).toBe(timestamp);
  });
});
