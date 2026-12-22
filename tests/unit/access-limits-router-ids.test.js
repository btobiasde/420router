import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Limits on a model written the way clients send it: "cc/claude-opus-5-6".
const NODE = "openai-compatible-chat-test";
let dir;
let db;
let enforce;
let key;

async function setLimits(limits) {
  const { parseLimits } = await import("@/lib/access/validate.js");
  const { updateUser } = await import("@/lib/db/repos/usersRepo.js");
  await updateUser(key.ownerUserId, { limits: parseLimits(limits) });
  enforce.clearAccessUsageCache();
}
const rule = (target, amount) => ({ rules: [{ scope: "model", target, amount, period: "day" }] });
const check = (provider, model) => enforce.accessDenialForSecret(key.key, { provider, model });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-limit-ids-"));
  process.env.DATA_DIR = dir;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
  enforce = await import("@/lib/access/enforce.js");
  const { createAccount } = await import("@/lib/access/accounts.js");
  const { getAdapter } = await import("@/lib/db/driver.js");
  await createAccount({ name: "CI" });
  const adapter = await getAdapter();
  key = adapter.get("SELECT key, ownerUserId FROM apiKeys LIMIT 1");
  const now = new Date().toISOString();
  adapter.run("INSERT INTO providerNodes(id, type, name, data, createdAt, updatedAt) VALUES(?, 'openai-compatible', 'Mine', ?, ?, ?)", [NODE, JSON.stringify({ prefix: "mine" }), now, now]);
  for (const [provider, model, cost] of [["claude", "claude-opus-5-6", 16], [NODE, "fast", 7], ["openrouter", "deepseek/deepseek-v4.1-flash", 3]]) {
    adapter.run("INSERT INTO usageHistory(timestamp, provider, model, apiKey, promptTokens, completionTokens, cost, status, tokens, meta) VALUES(?, ?, ?, ?, 1, 1, ?, 'ok', '{}', '{}')", [now, provider, model, key.key, cost]);
  }
});

afterAll(() => {
  delete process.env.DATA_DIR;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
});

describe("model limits with router ids", () => {
  it("counts and stops a built-in provider by its alias", async () => {
    await setLimits(rule("cc/claude-opus-5-6", 15));
    expect(await check("claude", "claude-opus-5-6")).toMatchObject({ status: 429 });
    expect(await check("claude", "claude-opus-5-5")).toBeNull();
    expect(await check("openrouter", "claude-opus-5-6")).toBeNull();
    await setLimits(rule("cc/claude-opus-5-6", 17));
    expect(await check("claude", "claude-opus-5-6")).toBeNull();
  });

  it("knows the prefix of a custom provider", async () => {
    await setLimits(rule("mine/fast", 5));
    expect(await check(NODE, "fast")).toMatchObject({ status: 429 });
    expect(await check("claude", "fast")).toBeNull();
  });

  it("keeps matching upstream ids that contain a slash", async () => {
    await setLimits(rule("deepseek/deepseek-v4.1-flash", 2));
    expect(await check("openrouter", "deepseek/deepseek-v4.1-flash")).toMatchObject({ status: 429 });
  });

  it("applies to blocked and allowed models", async () => {
    await setLimits({ blocked: { providers: [], models: ["cc/claude-opus-5-6"] } });
    expect(await check("claude", "claude-opus-5-6")).toMatchObject({ status: 403 });
    expect(await check("claude", "claude-sonnet-5-6")).toBeNull();
    await setLimits({ allowOnly: { providers: [], models: ["cc/claude-opus-5-6"] } });
    expect(await check("claude", "claude-opus-5-6")).toBeNull();
    expect(await check("claude", "claude-sonnet-5-6")).toMatchObject({ status: 403 });
  });

  it("shows the spend of the rule", async () => {
    await setLimits(rule("cc/claude-opus-5-6", 20));
    const { getUserById } = await import("@/lib/db/repos/usersRepo.js");
    const snapshot = await enforce.usageSnapshotForUser(await getUserById(key.ownerUserId));
    expect(snapshot.rules[0]).toMatchObject({ used: 16, pct: 80 });
  });
});
