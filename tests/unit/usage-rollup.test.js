// The usage rollup must give the same numbers as the raw history at any time:
// before the first sync, with a stale cursor, and after a sync.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-20T21:46:30.000Z");
const SINCE = "2026-12-18T09:13:27.000Z";
const KEY = "sk-test-rollup-key-1";

let tempDir;
let db;
let rollup;
let users;
const originalDataDir = process.env.DATA_DIR;

function insert(ms, over = {}) {
  const row = { provider: "claude", model: "claude-opus-5-5", apiKey: KEY, prompt: 1000, output: 50, cost: 0.25, status: "ok", tokens: {}, meta: {}, ...over };
  db.run(
    `INSERT INTO usageHistory(timestamp, provider, model, connectionId, apiKey, endpoint, promptTokens, completionTokens, cost, status, tokens, meta)
     VALUES(?, ?, ?, 'c1', ?, '/v1/messages', ?, ?, ?, ?, ?, ?)`,
    [new Date(ms).toISOString(), row.provider, row.model, row.apiKey, row.prompt, row.output, row.cost, row.status, JSON.stringify(row.tokens), JSON.stringify(row.meta)]
  );
}

function totals(sinceIso) {
  const source = rollup.usageSource(db, sinceIso);
  return db.get(
    `SELECT SUM(requests) requests, SUM(promptTokens) prompt, SUM(uncachedTokens) uncached, SUM(cachedTokens) cached,
            SUM(rtkTokens) rtk, SUM(errors) errors, ROUND(SUM(cost), 6) cost FROM ${source.sql}`,
    source.params
  );
}

const cursor = () => db.get("SELECT value FROM _meta WHERE key = ?", [rollup.ROLLUP_CURSOR_KEY])?.value;

const FAST = { tokens: { cached_tokens: 400, speed: "fast" } };

function bySpeed(sinceIso) {
  const source = rollup.usageSource(db, sinceIso);
  return db.all(
    `SELECT COALESCE(speed, '') speed, SUM(requests) requests, SUM(promptTokens) prompt, ROUND(SUM(cost), 6) cost
       FROM ${source.sql} GROUP BY 1 ORDER BY 1`,
    source.params
  );
}

const OLD_DIMENSIONS = "bucket, provider, connectionId, apiKey, clientTool, clientIp, model, endpoint, requestedModel, routedModel, rule, savers";
const OLD_SUMS = ["requests", "promptTokens", "completionTokens", "cachedTokens", "cacheWriteTokens", "uncachedTokens", "rtkTokens", "headroomTokens", "cost", "errors"];

// The rows as an image without the speed column writes them: speeds merged, speed NULL.
function asWrittenByOldImage(fromKey = "") {
  db.run(`CREATE TEMP TABLE old AS SELECT ${OLD_DIMENSIONS}, ${OLD_SUMS.map((c) => `SUM(${c}) AS ${c}`).join(", ")}, MAX(lastAt) AS lastAt
            FROM usageRollup WHERE bucket >= '${fromKey}' GROUP BY ${OLD_DIMENSIONS}`);
  db.run("DELETE FROM usageRollup WHERE bucket >= ?", [fromKey]);
  db.run(`INSERT INTO usageRollup(${OLD_DIMENSIONS}, ${OLD_SUMS.join(", ")}, lastAt) SELECT * FROM old`);
  db.run("DROP TABLE old");
}

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-rollup-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  delete globalThis.__usageRollup;
  vi.resetModules();
  db = await (await import("@/lib/db/driver.js")).getAdapter();
  rollup = await import("@/lib/db/repos/usageRollup.js");
  users = await import("@/lib/db/repos/usersRepo.js");
  for (let i = 0; i < 700; i++) {
    insert(NOW - 72 * HOUR + i * 6 * 60 * 1000, {
      provider: i % 3 ? "claude" : null,
      status: i % 50 ? "ok" : "error",
      tokens: { cached_tokens: i % 2 ? 1200 : 400, cache_creation_input_tokens: 100 },
      meta: { requestedModel: "claude-opus-5", savings: { rtkBytesSaved: i, savers: ["rtk"] } },
    });
  }
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
  delete global._dbAdapter;
  delete globalThis.__usageRollup;
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("usage rollup", () => {
  it("matches the raw history before, after and between syncs, also for an unaligned start", async () => {
    const before = totals(SINCE);
    const raw = db.get("SELECT COUNT(*) n, SUM(promptTokens) prompt FROM usageHistory WHERE timestamp >= ?", [SINCE]);
    expect(before.requests).toBe(raw.n);
    expect(before.prompt).toBe(raw.prompt);

    await rollup.syncRollup(db, NOW);
    expect(rollup.usageSource(db, SINCE).sql).toContain("usageRollup");
    expect(totals(SINCE)).toEqual(before);

    insert(NOW + 1000);
    insert(NOW + 2 * HOUR);
    const stale = totals(SINCE);
    expect(stale.requests).toBe(before.requests + 2);
    await rollup.syncRollup(db, NOW + 3 * HOUR);
    expect(totals(SINCE)).toEqual(stale);
  });

  it("clamps uncached tokens and rounds saver estimates per request", async () => {
    db.run("DELETE FROM usageHistory");
    insert(NOW - HOUR, { prompt: 100, tokens: { cached_tokens: 500 }, meta: { savings: { rtkBytesSaved: 6 } } });
    insert(NOW - HOUR, { prompt: 1000, tokens: { cached_tokens: 200 }, meta: { savings: { rtkBytesSaved: 6 } } });
    await rollup.syncRollup(db, NOW);
    expect(totals(SINCE)).toMatchObject({ uncached: 800, cached: 700, rtk: 4 });
  });

  it("picks up a late write within the lag window and is idempotent", async () => {
    await rollup.syncRollup(db, NOW);
    const first = totals(SINCE);
    insert(NOW - 5 * 60 * 1000);
    await rollup.syncRollup(db, NOW + 1000);
    await rollup.syncRollup(db, NOW + 2000);
    expect(totals(SINCE).requests).toBe(first.requests + 1);
  });

  it("never lets the cursor pass a bucket that can still change", async () => {
    await rollup.syncRollup(db, NOW);
    expect(Number(cursor())).toBe(Date.parse("2026-12-20T21:30:00.000Z"));
  });

  it("keeps standard and fast apart within one bucket, raw and rolled up", async () => {
    db.run("DELETE FROM usageHistory");
    insert(NOW - HOUR, { cost: 1 });
    insert(NOW - HOUR, { cost: 2, ...FAST });
    insert(NOW - HOUR, { cost: 4, tokens: { speed: "standard" } });
    const expected = [
      { speed: "", requests: 2, prompt: 2000, cost: 5 },
      { speed: "fast", requests: 1, prompt: 1000, cost: 2 },
    ];
    expect(bySpeed(SINCE)).toEqual(expected);
    await rollup.syncRollup(db, NOW);
    expect(rollup.usageSource(db, SINCE).sql).toContain("usageRollup");
    expect(bySpeed(SINCE)).toEqual(expected);
  });

  it("repairs only the fast windows of rows written without a speed", async () => {
    insert(NOW - 10 * HOUR, FAST);
    await rollup.syncRollup(db, NOW);
    const expected = bySpeed(SINCE);
    const sums = totals(SINCE);

    asWrittenByOldImage();
    db.run("DELETE FROM _meta WHERE key = ?", [rollup.SPEED_CURSOR_KEY]);
    expect(bySpeed(SINCE).map((r) => r.speed)).toEqual([""]);
    expect(totals(SINCE)).toEqual(sums);

    await rollup.syncRollup(db, NOW);
    expect(bySpeed(SINCE)).toEqual(expected);
    expect(totals(SINCE)).toEqual(sums);
    const untouched = db.get("SELECT COUNT(*) n FROM usageRollup WHERE speed IS NULL").n;
    expect(untouched).toBeGreaterThan(db.get("SELECT COUNT(*) n FROM usageRollup").n / 2);
  });

  it("repairs what an older image wrote later, without rereading checked rows", async () => {
    await rollup.syncRollup(db, NOW);
    const checked = Number(cursor());
    insert(NOW + 60 * 1000, FAST);
    await rollup.syncRollup(db, NOW + 2 * HOUR);
    asWrittenByOldImage(new Date(checked).toISOString().slice(0, 16));
    db.run("UPDATE _meta SET value = ? WHERE key = ?", [String(checked), rollup.SPEED_CURSOR_KEY]);
    expect(bySpeed(SINCE).map((r) => r.speed)).toEqual([""]);

    const all = vi.spyOn(db, "run");
    await rollup.syncRollup(db, NOW + 2 * HOUR + 1000);
    const rebuiltFrom = all.mock.calls.filter(([sql]) => sql.startsWith("DELETE FROM usageRollup")).map(([, p]) => p[0]);
    all.mockRestore();

    expect(bySpeed(SINCE)).toContainEqual({ speed: "fast", requests: 1, prompt: 1000, cost: 0.25 });
    expect(rebuiltFrom.every((key) => key >= new Date(checked).toISOString().slice(0, 16))).toBe(true);
  });

  it("adds the column to an existing rollup and keeps its rows", async () => {
    await rollup.syncRollup(db, NOW);
    const before = totals(SINCE);
    db.exec("ALTER TABLE usageRollup DROP COLUMN speed");
    db.run("UPDATE _meta SET value = '12' WHERE key = 'schemaVersion'");
    global._dbAdapter.instance.close();
    delete global._dbAdapter;
    vi.resetModules();
    db = await (await import("@/lib/db/driver.js")).getAdapter();
    rollup = await import("@/lib/db/repos/usageRollup.js");

    expect(db.all("PRAGMA table_info(usageRollup)").map((c) => c.name)).toContain("speed");
    expect(totals(SINCE)).toEqual(before);
  });

  it("looks back at least as far as the longest Insights period", async () => {
    const { INSIGHT_PERIODS } = await import("@/lib/insights/index.js");
    expect(rollup.SPEED_LOOKBACK_MS).toBeGreaterThanOrEqual(Math.max(...Object.values(INSIGHT_PERIODS).map((p) => p.ms)));
  });

  it("works on an empty history", async () => {
    db.run("DELETE FROM usageHistory");
    await rollup.syncRollup(db, NOW);
    expect(cursor()).toBeUndefined();
    expect(await users.sumCostForKeys([KEY], SINCE)).toBe(0);
  });

  it("keeps spend with a rotated key, so rotating cannot reset a limit", async () => {
    const { createApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { replaceApiKeySecret } = await import("@/lib/share/repo.js");
    const key = await createApiKey("Rotating", "machine-12345678");
    insert(NOW - 10 * HOUR, { apiKey: key.key, cost: 7 });
    await rollup.syncRollup(db, NOW);
    expect(await replaceApiKeySecret(key.id, key.key, "sk-rotated")).toBe(true);
    expect(await users.sumCostForKeys(["sk-rotated"], SINCE)).toBeCloseTo(7, 6);
    expect(await users.sumCostForKeys([key.key], SINCE)).toBe(0);
  });

  it("filters spend by provider and by model with a vendor prefix", async () => {
    insert(NOW - 10 * HOUR, { provider: "openrouter", model: "deepseek/deepseek-chat", cost: 3 });
    await rollup.syncRollup(db, NOW);
    expect(await users.sumCostForKeys([KEY], SINCE, { provider: "openrouter" })).toBeCloseTo(3, 6);
    expect(await users.sumCostForKeys([KEY], SINCE, { model: "deepseek-chat" })).toBeCloseTo(3, 6);
  });
});
