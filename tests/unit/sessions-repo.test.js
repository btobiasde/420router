// Sessions store and per-key prompt against a real SQLite database.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let tempDir;
const originalDataDir = process.env.DATA_DIR;

async function boot() {
  delete global._dbAdapter;
  vi.resetModules();
  const db = await import("@/lib/db/index.js");
  const { getAdapter } = await import("@/lib/db/driver.js");
  const { createSessionStore } = await import("@/lib/db/repos/sessionsRepo.js");
  const adapter = await getAdapter();
  return { db, adapter, store: createSessionStore(adapter) };
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-sessions-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("sessions store", () => {
  it("upserts, loads and prunes sessions without message content", async () => {
    const { store } = await boot();
    const now = Date.now();
    store.upsertSessions([
      { id: "a", lastSeenAt: now, requests: 3, model: "claude-fable-5-2", contextTokens: 500000, messages: [{ secret: "x" }] },
      { id: "old", lastSeenAt: now - 10 * 864e5, requests: 1 },
    ]);
    store.upsertSessions([{ id: "a", lastSeenAt: now + 1, requests: 4, model: "claude-fable-5-2" }]);
    const loaded = store.loadSessions(now - 864e5);
    expect(loaded.map((s) => [s.id, s.requests])).toEqual([["a", 4]]);
    expect(JSON.stringify(loaded)).not.toContain("secret");
    store.pruneSessions(now - 864e5);
    expect(store.loadSessions(0).map((s) => s.id)).toEqual(["a"]);
  });

  it("persists recorded provider account history in SQLite", async () => {
    const { store } = await boot();
    const now = Date.now();
    const connections = { account: { provider: "claude", requests: 2, lastAt: now } };
    store.upsertSessions([{ id: "a", lastSeenAt: now, connectionId: "account", connections }]);
    expect(store.loadSessions(now)[0].connections).toEqual(connections);
  });

  it("saves and reloads instructions with their delivery positions", async () => {
    const { store } = await boot();
    const ins = { id: "i1", target: "*", text: "hi", createdAt: Date.now(), deliveredTo: { s1: 4 }, retiredFor: {} };
    store.saveInstruction(ins);
    store.saveInstruction({ ...ins, deliveredTo: { s1: 4, s2: 9 } });
    expect(store.getInstruction("i1").deliveredTo).toEqual({ s1: 4, s2: 9 });
    expect(store.loadInstructions(0).map((i) => i.id)).toEqual(["i1"]);
    expect(store.loadInstructions(Date.now() + 1000)).toEqual([]);
  });
});

describe("per-key prompt", () => {
  it("is stored on the key and read back", async () => {
    const { db } = await boot();
    const key = await db.createApiKey("team", "machine-1");
    expect((await db.getApiKeyById(key.id)).customPrompt).toBe("");
    await db.updateApiKey(key.id, { customPrompt: "Start a new chat per task." });
    expect((await db.getApiKeyByKey(key.key)).customPrompt).toBe("Start a new chat per task.");
    await db.updateApiKey(key.id, { isActive: false });
    expect((await db.getApiKeyById(key.id)).customPrompt).toBe("Start a new chat per task.");
  });
});
