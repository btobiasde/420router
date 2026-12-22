import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Anthropic does not tell a key its own balance, so the router tracks it:
// entered balance minus what it billed through that connection since then.

let tempDir;
let db;
let getKeyBudget;
const originalDataDir = process.env.DATA_DIR;

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "key-budget-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  db = await (await import("@/lib/db/driver.js")).getAdapter();
  ({ getKeyBudget } = await import("../../src/lib/keyBudget.js"));
});

afterAll(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
  delete global._dbAdapter;
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("prepaid key balance", () => {
  it("subtracts router-billed cost since the balance was entered", async () => {
    const rows = [
      { connectionId: "k1", timestamp: "2026-11-22T00:00:00Z", cost: 99 },
      { connectionId: "k1", timestamp: "2026-11-22T01:20:00Z", cost: 12.5 },
      { connectionId: "k1", timestamp: "2026-11-22T01:30:00Z", cost: 7.25 },
      { connectionId: "other", timestamp: "2026-11-22T01:30:00Z", cost: 50 },
    ];
    for (const r of rows) {
      db.run(
        "INSERT INTO usageHistory(timestamp, provider, model, connectionId, cost, tokens, meta) VALUES(?, 'claude', 'm', ?, ?, '{}', '{}')",
        [r.timestamp, r.connectionId, r.cost]
      );
    }
    const b = await getKeyBudget({ id: "k1", providerSpecificData: { budgetUsd: 400, budgetSince: "2026-11-22T01:00:00Z" } });
    expect(b.spentUsd).toBe(19.75);
    expect(b.remainingUsd).toBe(380.25);
    expect(b.requests).toBe(2);
  });

  it("returns nothing when no balance was entered", async () => {
    expect(await getKeyBudget({ id: "k2", providerSpecificData: {} })).toBeNull();
    expect(await getKeyBudget({ id: "k3", providerSpecificData: { budgetUsd: 0, budgetSince: "2026-11-22T00:00:00Z" } })).toBeNull();
  });
});
