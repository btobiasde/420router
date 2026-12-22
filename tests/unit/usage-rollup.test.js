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
