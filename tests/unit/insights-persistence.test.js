import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// End-to-end through the real SQLite layer: a request's savings context must
// survive saveUsageStats -> usageHistory.meta -> getInsights.

let tempDir;
let db;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-insights-"));
  process.env.DATA_DIR = tempDir;
  // The adapter lives on `global` and survives resetModules - drop it so each
  // test gets its own database file.
  delete global._dbAdapter;
  globalThis.__insightsCache?.clear();
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
  delete global._dbAdapter;
  delete process.env.DATA_DIR;
  globalThis.__insightsCache?.clear();
});

async function metaRows() {
  const { getAdapter } = await import("@/lib/db/driver.js");
  const a = await getAdapter();
  return a.all("SELECT model, meta FROM usageHistory").map((r) => ({ model: r.model, meta: JSON.parse(r.meta || "{}") }));
}

async function flush() {
  // saveUsageStats fires saveRequestUsage without awaiting it.
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
}

describe("insights persistence", () => {
  it("stores the savings context in meta and aggregates it", async () => {
    const { saveUsageStats } = await import("../../open-sse/handlers/chatCore/requestDetail.js");
    saveUsageStats({
      provider: "claude",
      model: "claude-opus-5-5",
      tokens: { prompt_tokens: 200000, completion_tokens: 500, cached_tokens: 190000, cache_creation_input_tokens: 2000 },
      connectionId: "c1",
      apiKey: "sk-test-key",
      endpoint: "/v1/messages",
      requestedModel: "claude-opus-5",
      clientTool: "claude",
      savings: { rule: "claude-opus-5", savers: ["rtk"], rtkBytesSaved: 8000 },
      silent: true,
    });
    await flush();

    const rows = await metaRows();
    const row = rows.find((r) => r.model === "claude-opus-5-5");
    expect(row).toBeTruthy();
    expect(row.meta).toMatchObject({
      requestedModel: "claude-opus-5",
      routedModel: "claude-opus-5-5",
      savings: { rule: "claude-opus-5", savers: ["rtk"], rtkBytesSaved: 8000 },
    });

    const { getInsights } = await import("../../src/lib/insights/index.js");
    const ins = await getInsights({ period: "24h" });
    expect(ins.totals.requests).toBe(1);
    expect(ins.totals.saved.rewrite).toBeGreaterThan(0);
    expect(ins.totals.saved.cache).toBeGreaterThan(0);
    expect(ins.totals.saved.rtk).toBeGreaterThan(0);
    expect(ins.rules[0]).toMatchObject({ rule: "claude-opus-5", requests: 1 });
  });

  it("keeps meta unchanged when there is no savings context", async () => {
    const { saveUsageStats } = await import("../../open-sse/handlers/chatCore/requestDetail.js");
    saveUsageStats({
      provider: "claude", model: "claude-sonnet-5-5",
      tokens: { prompt_tokens: 100, completion_tokens: 10 },
      requestedModel: "claude-sonnet-5-5", silent: true,
    });
    await flush();
    const rows = await metaRows();
    expect(rows.find((r) => r.model === "claude-sonnet-5-5").meta.savings).toBeUndefined();
  });

  it("filters by model and ignores rows outside the period", async () => {
    await db.saveRequestUsage({
      provider: "claude", model: "claude-opus-5-5", timestamp: new Date(Date.now() - 3 * 864e5).toISOString(),
      tokens: { prompt_tokens: 10, completion_tokens: 1 }, meta: {},
    });
    await db.saveRequestUsage({
      provider: "claude", model: "claude-haiku-5-5",
      tokens: { prompt_tokens: 10, completion_tokens: 1 }, meta: {},
    });
    const { getInsights } = await import("../../src/lib/insights/index.js");
    expect((await getInsights({ period: "24h" })).totals.requests).toBe(1);
    expect((await getInsights({ period: "7d" })).totals.requests).toBe(2);
    expect((await getInsights({ period: "7d", model: "claude-haiku-5-5" })).totals.requests).toBe(1);
  });

  it("reports fast and standard requests of one bucket at the booked cost, raw, rolled up and repaired", async () => {
    const timestamp = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const save = (provider, model, completion, speed) => db.saveRequestUsage({
      provider, model, timestamp,
      tokens: { prompt_tokens: 20000, completion_tokens: completion, cached_tokens: 15000, ...(speed && { speed }) },
    });
    await db.updatePricing({ claude: { "claude-opus-5-5": { input: 7, output: 30, cached: 1 } } });
    await save("codex", "gpt-6.3-astra", 100);
    await save("codex", "gpt-6.3-astra", 101, "fast");
    await save("claude", "claude-opus-5-5", 102, "fast");

    const a = await (await import("@/lib/db/driver.js")).getAdapter();
    const rollup = await import("@/lib/db/repos/usageRollup.js");
    const { getInsights, invalidateInsights } = await import("../../src/lib/insights/index.js");
    const booked = a.get("SELECT SUM(cost) cost FROM usageHistory").cost;
    const expectBooked = async () => {
      invalidateInsights();
      const ins = await getInsights({ period: "24h" });
      expect(ins.totals.requests).toBe(3);
      expect(ins.totals.cost.actual).toBeCloseTo(booked, 10);
    };

    await expectBooked();
    await rollup.syncRollup(a);
    expect(a.get("SELECT COUNT(*) n FROM usageRollup WHERE speed = 'fast'").n).toBe(2);
    await expectBooked();

    a.run("UPDATE usageRollup SET speed = NULL");
    a.run("DELETE FROM _meta WHERE key = ?", [rollup.SPEED_CURSOR_KEY]);
    await rollup.syncRollup(a);
    await expectBooked();
  });

  it("applies the Astra threshold per request, including fast mode and old rollup windows", async () => {
    const timestamp = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const model = "gpt-6.3-astra";
    let completion = 300;
    for (const prompt_tokens of [150000, 150000, 272000, 272001, 416233]) {
      for (const speed of ["fast", "standard"]) {
        await db.saveRequestUsage({ provider: "codex", model, timestamp,
          tokens: { prompt_tokens, cached_tokens: prompt_tokens - 1000, completion_tokens: completion++, speed } });
      }
    }
    const a = await (await import("@/lib/db/driver.js")).getAdapter();
    const rollup = await import("@/lib/db/repos/usageRollup.js");
    const { getInsights, invalidateInsights } = await import("@/lib/insights/index.js");
    const booked = a.get("SELECT SUM(cost) cost FROM usageHistory").cost;
    const check = async () => {
      invalidateInsights();
      const { totals } = await getInsights({ period: "24h", model });
      expect(totals.requests).toBe(10);
      expect(totals.cost.actual).toBeCloseTo(booked, 10);
    };
    await check();
    await rollup.syncRollup(a);
    await check();
    a.run("UPDATE usageRollup SET speed = NULL, contextFloor = NULL");
    a.run("DELETE FROM _meta WHERE key = ?", [rollup.SPEED_CURSOR_KEY]);
    await rollup.syncRollup(a);
    await check();
  });

  it("summarizes accounts without leaking credentials", async () => {
    const conn = await db.createProviderConnection({
      provider: "claude", authType: "oauth", name: "Main", isActive: true,
      accessToken: "secret-access", refreshToken: "secret-refresh",
    });
    // Locks are written by the account-fallback path via an update, not on create.
    await db.updateProviderConnection(conn.id, {
      "modelLock_claude-opus-5-5": new Date(Date.now() + 60_000).toISOString(),
    });
    const { getInsights } = await import("../../src/lib/insights/index.js");
    const ins = await getInsights({ period: "24h" });
    const acc = ins.accounts.find((a) => a.name === "Main");
    expect(acc.locks).toEqual([expect.objectContaining({ model: "claude-opus-5-5", active: true })]);
    const dump = JSON.stringify(ins);
    expect(dump).not.toContain("secret-access");
    expect(dump).not.toContain("secret-refresh");
  });
});
