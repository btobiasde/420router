import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const original = process.env.DATA_DIR;
let dir; let repo; let route; let insights; let usage; let db;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "peak-"));
  process.env.DATA_DIR = dir;
  delete global._dbAdapter;
  vi.resetModules();
  db = await (await import("@/lib/db/driver.js")).getAdapter();
  repo = await import("@/lib/db/repos/pricingRepo.js");
  route = await import("@/app/api/pricing/route.js");
  insights = await import("@/lib/insights/index.js");
  usage = await import("@/lib/db/repos/usageRepo.js");
});
afterAll(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
  delete global._dbAdapter;
  fs.rmSync(dir, { recursive: true, force: true });
  if (original === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = original;
});

const patch = (body) => route.PATCH(new Request("http://x/api/pricing", { method: "PATCH", body: JSON.stringify(body) }));
const RATES = { input: 1, output: 2, cached: 0.1, reasoning: 2, cache_creation: 1 };
const PEAK = { timezone: "UTC", windows: [{ days: [1, 2, 3, 4, 5], start: "01:00", end: "04:00" }], holidays: null, rates: { input: 3, output: 6 } };

describe("stored peak pricing", () => {
  it("records cost with the rate of the entry time and prices insights the same way", async () => {
    const recent = new Date(Date.now() - 6 * 24 * 3600 * 1000);
    while ([0, 6].includes(recent.getUTCDay())) recent.setUTCDate(recent.getUTCDate() + 1);
    const stamp = (hour) => `${recent.toISOString().slice(0, 10)}T${hour}:30:00.000Z`;
    const tokens = { prompt_tokens: 1_000_000, completion_tokens: 0 };
    for (const hour of ["02", "05"]) {
      await usage.saveRequestUsage({ provider: "opencode-go", model: "deepseek-v4.1-flash", tokens, timestamp: stamp(hour), status: "ok" });
    }
    const costs = db.all("SELECT cost FROM usageHistory ORDER BY timestamp").map((r) => r.cost);
    expect(costs[0]).toBeCloseTo(0.3, 10);
    expect(costs[1]).toBeCloseTo(0.15, 10);
    const result = await insights.getInsights({ period: "30d" });
    expect(result.totals.cost.actual).toBeCloseTo(0.45, 10);
    expect(result.series).toHaveLength(1);
  });

  it("saves a peak schedule and removes it with null", async () => {
    expect((await patch({ custom: { m: { ...RATES, peak: PEAK } } })).status).toBe(200);
    expect((await repo.getPricingForModel("custom", "m")).peak.rates).toEqual({ input: 3, output: 6 });
    expect((await patch({ custom: { m: { ...RATES, peak: null } } })).status).toBe(200);
    expect(await repo.getPricingForModel("custom", "m")).toEqual(RATES);
  });

  it("rejects an invalid schedule", async () => {
    const res = await patch({ custom: { m: { ...RATES, peak: { ...PEAK, windows: [] } } } });
    expect(res.status).toBe(400);
  });

  it("keeps an override without peak flat", async () => {
    await patch({ deepseek: { "deepseek-v4-pro": RATES } });
    expect((await repo.getPricing()).deepseek["deepseek-v4-pro"]).toEqual(RATES);
    expect(await repo.getPricingForModel("deepseek", "deepseek-v4-pro")).toEqual(RATES);
  });
});

describe("bulk save", () => {
  it("accepts the whole merged map and keeps the peak schedules", async () => {
    await repo.resetAllPricing();
    const all = await (await route.GET(new Request("http://x/api/pricing"))).json();
    expect((await patch(all)).status).toBe(200);
    expect((await repo.getPricingForModel("deepseek", "deepseek-v4-pro")).peak.holidays).toBe("CN");
  });
});
