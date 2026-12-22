// GET /api/keys exposes lastUsed and monthSpend per key (additive fields),
// computed with one grouped query, and keeps the role scoping unchanged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let tempDir;
let session = null;
const originalDataDir = process.env.DATA_DIR;

vi.mock("@/lib/auth/currentUser", () => ({
  readSession: async () => session,
}));

beforeEach(() => {
  vi.resetModules();
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-usage-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  session = null;
});

afterEach(() => {
  delete global._dbAdapter;
  if (tempDir) try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

function insertUsage(db, apiKey, cost, timestamp) {
  db.run(
    `INSERT INTO usageHistory(timestamp, provider, model, apiKey, promptTokens, completionTokens, cost, tokens, meta)
     VALUES(?, 'claude', 'claude-opus-5-5', ?, 10, 10, ?, '{}', '{}')`,
    [timestamp, apiKey, cost]
  );
}

async function setup() {
  const driver = await import("@/lib/db/driver.js");
  const apiKeysRepo = await import("@/lib/db/repos/apiKeysRepo.js");
  const usersRepo = await import("@/lib/db/repos/usersRepo.js");
  const route = await import("../../src/app/api/keys/route.js");
  const db = await driver.getAdapter();
  return { db, apiKeysRepo, usersRepo, route };
}

describe("GET /api/keys usage fields", () => {
  it("adds lastUsed and monthSpend for admin, counting only the current UTC month", async () => {
    const { db, apiKeysRepo, route } = await setup();
    const a = await apiKeysRepo.createApiKey("Key A", "machine-12345678");
    const b = await apiKeysRepo.createApiKey("Key B", "machine-12345678");
    const now = new Date();
    const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 1)).toISOString();
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)).toISOString();
    const latest = new Date(now.getTime() - 1000).toISOString();
    insertUsage(db, a.key, 1.25, thisMonth);
    insertUsage(db, a.key, 2.5, latest);
    insertUsage(db, a.key, 100, lastMonth);
    session = { role: "admin", username: "alice" };

    const res = await route.GET();
    const body = await res.json();
    const byName = Object.fromEntries(body.keys.map((k) => [k.name, k]));
    expect(byName["Key A"].monthSpend).toBeCloseTo(3.75, 6);
    expect(byName["Key A"].lastUsed).toBe(latest);
    expect(byName["Key A"].key).toBe(a.key);
    expect(byName["Key B"].monthSpend).toBe(0);
    expect(byName["Key B"].lastUsed).toBeNull();
    expect(b.id).toBeTruthy();
  });

  it("keeps role scoping: a user sees only own keys, masked, with usage fields", async () => {
    const { db, apiKeysRepo, usersRepo, route } = await setup();
    const user = await usersRepo.createUser({ username: "client-a" });
    const own = await apiKeysRepo.createApiKey("Own", "machine-12345678", user.id);
    const other = await apiKeysRepo.createApiKey("Other", "machine-12345678");
    insertUsage(db, own.key, 0.75, new Date().toISOString());
    insertUsage(db, other.key, 9, new Date().toISOString());
    session = { role: "user", userId: user.id, username: "client-a" };

    const body = await (await route.GET()).json();
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0].name).toBe("Own");
    expect(body.keys[0].masked).toBe(true);
    expect(body.keys[0].key).not.toBe(own.key);
    expect(body.keys[0].monthSpend).toBeCloseTo(0.75, 6);
    expect(body.keys[0].lastUsed).toBeTruthy();
  });

  it("does not list account-owned keys for the admin view (unchanged)", async () => {
    const { apiKeysRepo, usersRepo, route } = await setup();
    const user = await usersRepo.createUser({ username: "client-b" });
    await apiKeysRepo.createApiKey("Owned", "machine-12345678", user.id);
    await apiKeysRepo.createApiKey("Free", "machine-12345678");
    session = { role: "admin", username: "alice" };
    const body = await (await route.GET()).json();
    expect(body.keys.map((k) => k.name)).toEqual(["Free"]);
  });
});
