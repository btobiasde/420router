// Share links: migration 004, secret handling, admin + public API handlers,
// key isolation, regeneration and rate limits against a temp SQLite DB.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("uuid", () => ({ v4: () => globalThis.crypto.randomUUID() }));
vi.mock("bcryptjs", () => ({
  default: {
    hash: async (value) => `mock:${value}`,
    compare: async () => false,
    hashSync: () => "mock",
    compareSync: () => false,
  },
}));
vi.mock("next/server", () => {
  class MockResponse {
    constructor(body, init = {}) {
      this.status = init.status || 200;
      this.headers = new Headers(init.headers || {});
      this.body = body;
    }
    async json() {
      return this.body;
    }
  }
  return {
    NextResponse: {
      json: (body, init) => new MockResponse(body, init),
      next: () => ({ next: true }),
      redirect: (url) => ({ status: 307, url: String(url) }),
    },
  };
});
vi.mock("@/lib/auth/currentUser", () => ({
  requireAdmin: async () => ({ role: "admin", userId: "admin-1" }),
}));

let tempDir;
const originalDataDir = process.env.DATA_DIR;
const originalBaseUrl = process.env.NEXT_PUBLIC_BASE_URL;

function resetEnv() {
  delete process.env.NEXT_PUBLIC_BASE_URL;
  delete process.env.BASE_URL;
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-share-"));
  process.env.DATA_DIR = tempDir;
  resetEnv();
  delete global._dbAdapter;
  vi.resetModules();
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
  if (originalBaseUrl === undefined) delete process.env.NEXT_PUBLIC_BASE_URL;
  else process.env.NEXT_PUBLIC_BASE_URL = originalBaseUrl;
});

async function load() {
  const driver = await import("@/lib/db/driver.js");
  const apiKeysRepo = await import("@/lib/db/repos/apiKeysRepo.js");
  const usersRepo = await import("@/lib/db/repos/usersRepo.js");
  const shareRepo = await import("@/lib/share/repo.js");
  const service = await import("@/lib/share/service.js");
  const rateLimit = await import("@/lib/share/rateLimit.js");
  const adminRoute = await import("../../src/app/api/access/share-links/route.js");
  const adminIdRoute = await import("../../src/app/api/access/share-links/[id]/route.js");
  const adminUrlRoute = await import("../../src/app/api/access/share-links/[id]/url/route.js");
  const shareCrypto = await import("@/lib/share/crypto.js");
  const summaryRoute = await import("../../src/app/api/share/[id]/summary/route.js");
  const usageRoute = await import("../../src/app/api/share/[id]/usage/route.js");
  const liveRoute = await import("../../src/app/api/share/[id]/live/route.js");
  const keyRoute = await import("../../src/app/api/share/[id]/key/route.js");
  const regenRoute = await import("../../src/app/api/share/[id]/regenerate/route.js");
  const liveSessions = await import("open-sse/services/liveSessions.js");
  return {
    driver, apiKeysRepo, usersRepo, shareRepo, service, rateLimit, liveSessions,
    adminRoute, adminIdRoute, adminUrlRoute, shareCrypto, summaryRoute, usageRoute, liveRoute, keyRoute, regenRoute,
  };
}

function jsonRequest(url, { method = "GET", body, headers = {} } = {}) {
  return new Request(url, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function shareRequest(id, sub, secret, { method = "GET" } = {}) {
  const headers = secret === undefined ? {} : { "x-share-secret": secret };
  return jsonRequest(`http://localhost/api/share/${id}/${sub}`, { method, headers });
}

const ctx = (id) => ({ params: Promise.resolve({ id }) });

async function createAdminLink(mod, apiKeyId, expiresInDays = null) {
  const res = await mod.adminRoute.POST(jsonRequest("http://localhost/api/access/share-links", {
    method: "POST",
    body: { apiKeyId, expiresInDays },
  }));
  const body = await res.json();
  const url = body.data?.url || "";
  const [beforeHash, secret] = url.split("#");
  return { res, body, id: body.data?.id, url, secret, base: beforeHash };
}

function insertUsage(db, { apiKey, model = "model-a", provider = "openai", input = 100, output = 50, cost = 0.5, status = "ok", timestamp = new Date().toISOString(), meta = {} }) {
  db.run(
    `INSERT INTO usageHistory(timestamp, provider, model, connectionId, apiKey, endpoint, promptTokens, completionTokens, cost, status, tokens, meta, clientIp)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      timestamp, provider, model, "conn-secret-id", apiKey, "/v1/chat/completions",
      input, output, cost, status,
      JSON.stringify({ prompt_tokens: input, completion_tokens: output }),
      JSON.stringify(meta), "203.0.113.9",
    ]
  );
}

describe("migration 004 share links", () => {
  it("creates share_links table, columns and index", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const cols = db.all(`PRAGMA table_info(share_links)`).map((row) => row.name);
    expect(cols).toEqual(expect.arrayContaining([
      "id", "apiKeyId", "secretHash", "createdAt", "createdBy", "expiresAt", "revokedAt", "lastUsedAt",
    ]));
    const indexes = db.all(`PRAGMA index_list(share_links)`).map((row) => row.name);
    expect(indexes).toContain("idx_share_links_apiKeyId");
    const { latestVersion } = await import("@/lib/db/migrations/index.js");
    expect(latestVersion()).toBeGreaterThanOrEqual(5);
    const row = db.get(`SELECT value FROM _meta WHERE key = 'schemaVersion'`);
    expect(parseInt(row.value, 10)).toBe(latestVersion());
  });
});

describe("admin share-link API", () => {
  it("returns the full url once, stores only the sha256 of the secret", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");

    const created = await createAdminLink(mod, apiKey.id, 7);
    expect(created.res.status).toBe(201);
    expect(created.body.success).toBe(true);
    expect(created.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(created.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.base).toBe(`http://localhost/share/${created.id}`);
    expect(Date.parse(created.body.data.expiresAt)).toBeGreaterThan(Date.now());

    const row = db.get(`SELECT * FROM share_links WHERE id = ?`, [created.id]);
    expect(row.apiKeyId).toBe(apiKey.id);
    expect(row.secretHash).toBe(crypto.createHash("sha256").update(created.secret).digest("hex"));
    for (const value of Object.values(row)) {
      expect(String(value ?? "")).not.toContain(created.secret);
    }

    const listRes = await mod.adminRoute.GET(new Request(`http://localhost/api/access/share-links?apiKeyId=${apiKey.id}`));
    const listBody = await listRes.json();
    expect(listBody.data.link.id).toBe(created.id);
    expect(listBody.data.link.expiresAt).toBe(created.body.data.expiresAt);
    expect(JSON.stringify(listBody)).not.toContain(created.secret);
    expect(listBody.data.link.secretHash).toBeUndefined();
  });

  it("creating a second link revokes the first", async () => {
    const mod = await load();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const first = await createAdminLink(mod, apiKey.id);
    const second = await createAdminLink(mod, apiKey.id, 30);

    const firstRead = await mod.summaryRoute.GET(shareRequest(first.id, "summary", first.secret), ctx(first.id));
    expect(firstRead.status).toBe(404);
    const secondRead = await mod.summaryRoute.GET(shareRequest(second.id, "summary", second.secret), ctx(second.id));
    expect(secondRead.status).toBe(200);

    const meta = await mod.adminRoute.GET(new Request(`http://localhost/api/access/share-links?apiKeyId=${apiKey.id}`));
    const metaBody = await meta.json();
    expect(metaBody.data.link.id).toBe(second.id);
  });

  it("DELETE revokes the active link", async () => {
    const mod = await load();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);
    const del = await mod.adminIdRoute.DELETE(
      new Request(`http://localhost/api/access/share-links/${link.id}`, { method: "DELETE" }),
      ctx(link.id)
    );
    expect(del.status).toBe(200);
    const read = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect(read.status).toBe(404);
    const missing = await mod.adminIdRoute.DELETE(
      new Request(`http://localhost/api/access/share-links/${link.id}`, { method: "DELETE" }),
      ctx(link.id)
    );
    expect(missing.status).toBe(404);
  });

  it("rejects unknown keys and invalid expiry values", async () => {
    const mod = await load();
    const missing = await mod.adminRoute.POST(jsonRequest("http://localhost/api/access/share-links", {
      method: "POST",
      body: { apiKeyId: "nope" },
    }));
    expect(missing.status).toBe(404);
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    for (const bad of [0, 366, -1, 1.5, "abc", true]) {
      const res = await mod.adminRoute.POST(jsonRequest("http://localhost/api/access/share-links", {
        method: "POST",
        body: { apiKeyId: apiKey.id, expiresInDays: bad },
      }));
      expect(res.status).toBe(400);
    }
  });
});

describe("public share-link API access", () => {
  it("returns the same generic 404 for wrong secret, missing secret, unknown id, revoked and expired links", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);

    const wrong = await mod.summaryRoute.GET(shareRequest(link.id, "summary", "wrong-secret"), ctx(link.id));
    const missing = await mod.summaryRoute.GET(shareRequest(link.id, "summary", undefined), ctx(link.id));
    const unknown = await mod.summaryRoute.GET(shareRequest("doesnotexist", "summary", link.secret), ctx("doesnotexist"));
    for (const res of [wrong, missing, unknown]) {
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.message).toBe("Invalid or revoked link");
      expect(body.data).toBeNull();
    }

    db.run(`UPDATE share_links SET expiresAt = ? WHERE id = ?`, [new Date(Date.now() - 1000).toISOString(), link.id]);
    const expired = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect(expired.status).toBe(404);
    expect((await expired.json()).message).toBe("Invalid or revoked link");

    db.run(`UPDATE share_links SET expiresAt = NULL, revokedAt = ? WHERE id = ?`, [new Date().toISOString(), link.id]);
    const revoked = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect(revoked.status).toBe(404);
    expect((await revoked.json()).message).toBe("Invalid or revoked link");

    db.run(`DELETE FROM apiKeys WHERE id = ?`, [apiKey.id]);
    db.run(`UPDATE share_links SET revokedAt = NULL WHERE id = ?`, [link.id]);
    const deletedKey = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect(deletedKey.status).toBe(404);
  });

  it("reveals the full key only through /key and updates lastUsedAt at most once per minute", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);

    const summary = await (await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).json();
    expect(summary.data.name).toBe("Laptop");
    expect(summary.data.isActive).toBe(true);
    expect(summary.data.maskedKey).not.toBe(apiKey.key);
    expect(JSON.stringify(summary)).not.toContain(apiKey.key);
    expect(summary.data.limits).toEqual([]);

    const keyRes = await mod.keyRoute.GET(shareRequest(link.id, "key", link.secret), ctx(link.id));
    const keyBody = await keyRes.json();
    expect(keyBody.data.key).toBe(apiKey.key);

    const firstUsed = db.get(`SELECT lastUsedAt FROM share_links WHERE id = ?`, [link.id]).lastUsedAt;
    expect(firstUsed).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 15));
    await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    const secondUsed = db.get(`SELECT lastUsedAt FROM share_links WHERE id = ?`, [link.id]).lastUsedAt;
    expect(secondUsed).toBe(firstUsed);
  });

  it("keeps one link strictly to its own key: usage, live rows, summary and revealed key", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const keyA = await mod.apiKeysRepo.createApiKey("Key A", "machine-12345678");
    const keyB = await mod.apiKeysRepo.createApiKey("Key B", "machine-12345678");
    const now = Date.now();
    insertUsage(db, { apiKey: keyA.key, model: "model-a", cost: 0.5, input: 100, output: 50, timestamp: new Date(now - 2000).toISOString(), meta: { clientIp: "198.51.100.7", latencyMs: 321 } });
    insertUsage(db, { apiKey: keyA.key, model: "model-a", cost: 0.25, input: 200, output: 25, timestamp: new Date(now - 1000).toISOString() });
    insertUsage(db, { apiKey: keyA.key, model: "model-c", provider: "anthropic", cost: 0.1, input: 10, output: 5, timestamp: new Date(now - 500).toISOString() });
    insertUsage(db, { apiKey: keyB.key, model: "model-b", provider: "anthropic", cost: 9, input: 9000, output: 9000, timestamp: new Date(now - 300).toISOString() });

    const link = await createAdminLink(mod, keyA.id);

    const usageBody = await (await mod.usageRoute.GET(shareRequest(link.id, "usage?period=7d", link.secret), ctx(link.id))).json();
    expect(usageBody.data.period).toBe("7d");
    expect(usageBody.data.totals.requests).toBe(3);
    expect(usageBody.data.totals.cost).toBeCloseTo(0.85, 6);
    expect(usageBody.data.totals.inputTokens).toBe(310);
    expect(usageBody.data.totals.outputTokens).toBe(80);
    const modelNames = usageBody.data.models.map((row) => row.model);
    expect(modelNames.sort()).toEqual(["model-a", "model-c"]);
    expect(modelNames).not.toContain("model-b");
    expect(usageBody.data.models[0].model).toBe("model-a");
    expect(usageBody.data.models[0].cost).toBeCloseTo(0.75, 6);
    expect(usageBody.data.series).toHaveLength(7);
    expect(JSON.stringify(usageBody)).not.toContain(keyB.key);
    expect(JSON.stringify(usageBody)).not.toContain("conn-secret-id");
    expect(JSON.stringify(usageBody)).not.toContain("198.51.100.7");

    const todayBody = await (await mod.usageRoute.GET(shareRequest(link.id, "usage?period=today", link.secret), ctx(link.id))).json();
    expect(todayBody.data.period).toBe("24h");
    expect(todayBody.data.series).toHaveLength(24);
    expect(todayBody.data.models.some((row) => row.model === "model-b")).toBe(false);

    const liveBody = await (await mod.liveRoute.GET(shareRequest(link.id, "live", link.secret), ctx(link.id))).json();
    expect(liveBody.data.inFlight).toBe(0);
    expect(liveBody.data.recent).toHaveLength(3);
    expect(liveBody.data.recent.every((row) => row.model !== "model-b")).toBe(true);
    expect(liveBody.data.recent.map((row) => row.timestamp)).toEqual([...liveBody.data.recent.map((row) => row.timestamp)].sort().reverse());
    const recentText = JSON.stringify(liveBody);
    expect(recentText).not.toContain("conn-secret-id");
    expect(recentText).not.toContain("198.51.100.7");
    expect(recentText).not.toContain("clientIp");

    const linkB = await createAdminLink(mod, keyB.id);
    const keyBodyB = await (await mod.keyRoute.GET(shareRequest(linkB.id, "key", linkB.secret), ctx(linkB.id))).json();
    const summaryA = await (await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).json();
    expect(keyBodyB.data.key).toBe(keyB.key);
    expect(summaryA.data.maskedKey).not.toBe(keyBodyB.data.maskedKey);

    mod.liveSessions.resetLiveSessions();
    const handleA = mod.liveSessions.beginSessionRequest({
      sessionId: "session-a1", apiKeyId: keyA.id, apiKeyName: "Key A", clientTool: "cursor",
      model: "model-a", provider: "openai", body: { messages: [{ role: "user", content: "hello" }] },
    });
    const handleB = mod.liveSessions.beginSessionRequest({
      sessionId: "session-b1", apiKeyId: keyB.id, apiKeyName: "Key B", clientTool: "cursor",
      model: "model-b", provider: "anthropic", body: { messages: [{ role: "user", content: "hello" }] },
    });
    try {
      const liveA = await (await mod.liveRoute.GET(shareRequest(link.id, "live", link.secret), ctx(link.id))).json();
      expect(liveA.data.inFlight).toBe(1);
      expect(liveA.data.recent.every((row) => row.model !== "model-b")).toBe(true);
    } finally {
      handleA.end();
      handleB.end();
      mod.liveSessions.resetLiveSessions();
    }
  });

  it("shows account spend limits on the summary", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const limits = {
      rules: [{ scope: "all", target: "", amount: 5, period: "month" }],
      blocked: { providers: [], models: [] },
      allowOnly: { providers: [], models: [] },
    };
    const user = await mod.usersRepo.createUser({ username: "acct-share", limits });
    const apiKey = await mod.apiKeysRepo.createApiKey("Key A", "machine-12345678", user.id);
    insertUsage(db, { apiKey: apiKey.key, cost: 1.25 });
    const link = await createAdminLink(mod, apiKey.id);
    const summary = await (await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).json();
    expect(summary.data.limits).toHaveLength(1);
    expect(summary.data.limits[0].amount).toBe(5);
    expect(summary.data.limits[0].used).toBeCloseTo(1.25, 6);
    expect(summary.data.limits[0].period).toBe("month");
    expect(summary.data.limits[0].resetsAt).toBeTruthy();
    expect(JSON.stringify(summary)).not.toContain("acct-share");
  });
});

describe("regenerate key through a share link", () => {
  it("replaces only the key secret, invalidates the old key and keeps owner, limits and settings", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const limits = {
      rules: [{ scope: "all", target: "", amount: 5, period: "month" }],
      blocked: { providers: [], models: [] },
      allowOnly: { providers: [], models: [] },
    };
    const user = await mod.usersRepo.createUser({ username: "acct-regen", limits });
    const apiKey = await mod.apiKeysRepo.createApiKey("My key", "machine-12345678", user.id);
    await mod.apiKeysRepo.updateApiKey(apiKey.id, { requestLimit: 10, customPrompt: "stay", forceModel: "m1" });
    const before = await mod.apiKeysRepo.getApiKeyById(apiKey.id);
    const userBefore = db.get(`SELECT limits FROM users WHERE id = ?`, [user.id]);
    const link = await createAdminLink(mod, apiKey.id);

    const res = await mod.regenRoute.POST(shareRequest(link.id, "regenerate", link.secret, { method: "POST" }), ctx(link.id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    const newKey = body.data.key;
    expect(newKey).toBeTruthy();
    expect(newKey).not.toBe(before.key);
    expect(body.data.maskedKey).not.toContain(newKey);

    expect(await mod.apiKeysRepo.getApiKeyBySecret(before.key)).toBeNull();
    expect(await mod.apiKeysRepo.validateApiKey(before.key)).toBe(false);
    expect(await mod.apiKeysRepo.validateApiKey(newKey)).toBe(true);
    const byNew = await mod.apiKeysRepo.getApiKeyBySecret(newKey);
    expect(byNew.id).toBe(before.id);

    const after = await mod.apiKeysRepo.getApiKeyById(apiKey.id);
    expect(after.key).toBe(newKey);
    expect(after.name).toBe(before.name);
    expect(after.ownerUserId).toBe(before.ownerUserId);
    expect(after.machineId).toBe(before.machineId);
    expect(after.isActive).toBe(true);
    expect(after.requestLimit).toBe(10);
    expect(after.customPrompt).toBe("stay");
    expect(after.forceModel).toBe("m1");
    expect(after.access).toEqual(before.access);
    expect(db.get(`SELECT limits FROM users WHERE id = ?`, [user.id]).limits).toBe(userBefore.limits);

    const reveal = await (await mod.keyRoute.GET(shareRequest(link.id, "key", link.secret), ctx(link.id))).json();
    expect(reveal.data.key).toBe(newKey);
    expect(db.all(`SELECT COUNT(*) AS c FROM apiKeys`)[0].c).toBe(1);
  });

  it("moves usage history to the new secret so an account spend limit cannot be reset by regenerating", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const enforce = await import("../../src/lib/access/enforce.js");
    const limits = {
      rules: [{ scope: "all", target: "", amount: 1, period: "day" }],
      blocked: { providers: [], models: [] },
      allowOnly: { providers: [], models: [] },
    };
    const user = await mod.usersRepo.createUser({ username: "acct-daily", limits });
    const apiKey = await mod.apiKeysRepo.createApiKey("Daily key", "machine-12345678", user.id);
    const now = new Date();
    insertUsage(db, { apiKey: apiKey.key, model: "model-a", cost: 5, input: 1000, output: 500, timestamp: new Date(now.getTime() - 5000).toISOString() });
    insertUsage(db, { apiKey: apiKey.key, model: "model-c", provider: "anthropic", cost: 0.5, input: 100, output: 50, timestamp: new Date(now.getTime() - 1000).toISOString() });
    const link = await createAdminLink(mod, apiKey.id);

    enforce.clearAccessUsageCache();
    const blockedBefore = await enforce.accessDenialForSecret(apiKey.key);
    expect(blockedBefore?.status).toBe(429);

    const res = await mod.regenRoute.POST(shareRequest(link.id, "regenerate", link.secret, { method: "POST" }), ctx(link.id));
    expect(res.status).toBe(200);
    const newKey = (await res.json()).data.key;

    expect(await mod.apiKeysRepo.getApiKeyBySecret(apiKey.key)).toBeNull();
    expect(db.all(`SELECT COUNT(*) AS c FROM usageHistory WHERE apiKey = ?`, [apiKey.key])[0].c).toBe(0);
    expect(db.all(`SELECT COUNT(*) AS c FROM usageHistory WHERE apiKey = ?`, [newKey])[0].c).toBe(2);

    enforce.clearAccessUsageCache();
    const blockedAfter = await enforce.accessDenialForSecret(newKey);
    expect(blockedAfter?.status).toBe(429);
    expect(blockedAfter?.message).toMatch(/Daily limit reached/);

    const usageBody = await (await mod.usageRoute.GET(shareRequest(link.id, "usage?period=today", link.secret), ctx(link.id))).json();
    expect(usageBody.data.totals.requests).toBe(2);
    expect(usageBody.data.totals.cost).toBeCloseTo(5.5, 6);
    expect(usageBody.data.totals.inputTokens).toBe(1100);
    expect(usageBody.data.totals.outputTokens).toBe(550);
    expect(usageBody.data.models.map((row) => row.model).sort()).toEqual(["model-a", "model-c"]);

    const liveBody = await (await mod.liveRoute.GET(shareRequest(link.id, "live", link.secret), ctx(link.id))).json();
    expect(liveBody.data.recent).toHaveLength(2);
    expect(liveBody.data.recent.every((row) => row.model !== "model-b")).toBe(true);
  });
});

describe("rate limits", () => {
  it("closes the link when the key is deactivated or its account is deleted, and regenerate cannot revive it", async () => {
    const mod = await load();
    const user = await mod.usersRepo.createUser({ username: "acct-gone" });
    const apiKey = await mod.apiKeysRepo.createApiKey("Gone key", "machine-12345678", user.id);
    const link = await createAdminLink(mod, apiKey.id);
    expect((await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).status).toBe(200);

    await mod.apiKeysRepo.updateApiKey(apiKey.id, { isActive: false });
    expect((await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).status).toBe(404);
    const regen = await mod.regenRoute.POST(shareRequest(link.id, "regenerate", link.secret, { method: "POST" }), ctx(link.id));
    expect(regen.status).toBe(404);
    expect((await mod.apiKeysRepo.getApiKeyById(apiKey.id)).key).toBe(apiKey.key);

    await mod.apiKeysRepo.updateApiKey(apiKey.id, { isActive: true });
    expect((await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).status).toBe(200);

    expect(await mod.usersRepo.deleteAccountUser(user.id)).toBe(true);
    const stored = await mod.shareRepo.getShareLinkById(link.id);
    expect(stored.revokedAt).toBeTruthy();
    expect((await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id))).status).toBe(404);
  });

  it("allows 60 reads per minute per IP and link, then returns 429 with Retry-After", async () => {
    const mod = await load();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);
    mod.rateLimit.resetShareRateLimits();

    for (let i = 0; i < 60; i += 1) {
      const res = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
      expect(res.status).toBe(200);
    }
    const limited = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect(limited.status).toBe(429);
    const retryAfter = Number(limited.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    const body = await limited.json();
    expect(body.success).toBe(false);

    const otherLink = await createAdminLink(mod, apiKey.id);
    const otherRes = await mod.summaryRoute.GET(shareRequest(otherLink.id, "summary", otherLink.secret), ctx(otherLink.id));
    expect(otherRes.status).toBe(200);
  });

  it("allows 3 regenerations per hour per IP and link", async () => {
    const mod = await load();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);
    mod.rateLimit.resetShareRateLimits();

    for (let i = 0; i < 3; i += 1) {
      const res = await mod.regenRoute.POST(shareRequest(link.id, "regenerate", link.secret, { method: "POST" }), ctx(link.id));
      expect(res.status).toBe(200);
    }
    const limited = await mod.regenRoute.POST(shareRequest(link.id, "regenerate", link.secret, { method: "POST" }), ctx(link.id));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(1);

    const readRes = await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect(readRes.status).toBe(200);
  });
});

describe("showing and managing existing links", () => {
  const readUrl = async (mod, id) => {
    const res = await mod.adminUrlRoute.GET(jsonRequest(`http://localhost/api/access/share-links/${id}/url`), ctx(id));
    return { status: res.status, url: (await res.json()).data?.url, cache: res.headers.get("cache-control") };
  };
  const patch = (mod, id, body) => mod.adminIdRoute.PATCH(jsonRequest(`http://localhost/api/access/share-links/${id}`, { method: "PATCH", body }), ctx(id));
  const list = async (mod) => (await mod.adminRoute.GET(new Request("http://localhost/api/access/share-links"))).json();

  it("shows the same url again and stores the secret only encrypted, bound to its link", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);
    expect(await readUrl(mod, link.id)).toEqual({ status: 200, url: link.url, cache: "no-store" });

    const { secretEnc } = db.get(`SELECT secretEnc FROM share_links WHERE id = ?`, [link.id]);
    expect(secretEnc).not.toContain(link.secret);
    expect(mod.shareCrypto.decryptShareSecret(secretEnc, link.id)).toBe(link.secret);
    expect(mod.shareCrypto.decryptShareSecret(secretEnc, "other-link")).toBeNull();
    expect(mod.shareCrypto.decryptShareSecret(`${secretEnc.slice(0, -2)}xx`, link.id)).toBeNull();
    for (const bad of [null, "", "v1", "v2.a.b.c", "v1.a.b.c"]) expect(mod.shareCrypto.decryptShareSecret(bad, link.id)).toBeNull();
  });

  it("forgets the secret on revoke, replacement and account deletion", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const stored = (id) => db.get(`SELECT secretEnc, revokedAt FROM share_links WHERE id = ?`, [id]);
    const user = await mod.usersRepo.createUser({ username: "acct-gone" });
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678", user.id);
    const first = await createAdminLink(mod, apiKey.id);
    const second = await createAdminLink(mod, apiKey.id);
    expect(stored(first.id)).toMatchObject({ secretEnc: null });
    expect((await readUrl(mod, first.id)).status).toBe(404);
    await mod.adminIdRoute.DELETE(new Request("http://localhost/x", { method: "DELETE" }), ctx(second.id));
    expect(stored(second.id).secretEnc).toBeNull();
    const third = await createAdminLink(mod, apiKey.id);
    await mod.usersRepo.deleteAccountUser(user.id);
    expect(stored(third.id).secretEnc).toBeNull();
    expect(stored(third.id).revokedAt).toBeTruthy();
    expect((await readUrl(mod, "unknown")).status).toBe(404);
  });

  it("makes an older link visible only after it was opened with the right secret", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id);
    db.run(`UPDATE share_links SET secretEnc = NULL WHERE id = ?`, [link.id]);
    expect((await readUrl(mod, link.id)).status).toBe(409);
    expect((await list(mod)).data.items[0].canReveal).toBe(false);
    await mod.summaryRoute.GET(shareRequest(link.id, "summary", "wrong"), ctx(link.id));
    expect((await readUrl(mod, link.id)).status).toBe(409);
    await mod.summaryRoute.GET(shareRequest(link.id, "summary", link.secret), ctx(link.id));
    expect((await readUrl(mod, link.id)).url).toBe(link.url);
  });

  it("changes the expiry and rejects bad values or dead links", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const link = await createAdminLink(mod, apiKey.id, 7);
    const longer = await patch(mod, link.id, { expiresInDays: 90 });
    const body = await longer.json();
    expect(longer.status).toBe(200);
    expect(Date.parse(body.data.link.expiresAt)).toBeGreaterThan(Date.now() + 89 * 86400000);
    expect(JSON.stringify(body)).not.toMatch(/secret/i);
    expect((await (await patch(mod, link.id, { expiresInDays: null })).json()).data.link.expiresAt).toBeNull();
    for (const bad of [{ expiresInDays: 0 }, { expiresInDays: 366 }, { expiresInDays: "x" }, { other: 1 }]) {
      expect((await patch(mod, link.id, bad)).status).toBe(400);
    }
    db.run(`UPDATE share_links SET expiresAt = ? WHERE id = ?`, [new Date(Date.now() - 1000).toISOString(), link.id]);
    expect((await patch(mod, link.id, { expiresInDays: 30 })).status).toBe(404);
    expect((await readUrl(mod, link.id)).status).toBe(404);
  });

  it("lists every status, active first, without secrets and with a cap on old links", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const user = await mod.usersRepo.createUser({ username: "acct-list", displayName: "Jane" });
    const make = async (name, owner = null) => {
      const key = await mod.apiKeysRepo.createApiKey(name, "machine-12345678", owner);
      return { key, link: await createAdminLink(mod, key.id) };
    };
    const active = await make("active", user.id);
    const paused = await make("paused");
    const expired = await make("expired");
    const revoked = await make("revoked");
    const deleted = await make("deleted");
    db.run(`UPDATE apiKeys SET isActive = 0 WHERE id = ?`, [paused.key.id]);
    db.run(`UPDATE share_links SET expiresAt = '2020-01-01T00:00:00.000Z' WHERE id = ?`, [expired.link.id]);
    await mod.shareRepo.revokeShareLink(revoked.link.id);
    db.run(`DELETE FROM apiKeys WHERE id = ?`, [deleted.key.id]);
    for (let i = 0; i < 55; i += 1) {
      await mod.shareRepo.insertShareLink({ id: `old-${i}`, apiKeyId: revoked.key.id, secretHash: "h", createdAt: "2021-01-01T00:00:00.000Z", revokedAt: "2021-01-02T00:00:00.000Z" });
    }
    const body = await list(mod);
    const { items } = body.data;
    expect(Object.fromEntries(items.map((item) => [item.keyName, item.status]).reverse())).toEqual({ active: "active", paused: "paused", expired: "expired", revoked: "revoked" });
    expect(items.slice(0, 2).map((item) => item.keyName).sort()).toEqual(["active", "paused"]);
    expect(items).toHaveLength(52);
    expect(items.find((item) => item.keyName === "active")).toMatchObject({ ownerName: "Jane", apiKeyId: active.key.id, canReveal: true });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/secret/i);
    for (const entry of [active, paused, expired]) expect(text).not.toContain(entry.link.secret);
  });
});

describe("usage series", () => {
  it("adds up to the totals in every period and folds the fifth model into other", async () => {
    const mod = await load();
    const db = await mod.driver.getAdapter();
    const now = new Date("2026-12-10T14:35:00.000Z");
    const apiKey = await mod.apiKeysRepo.createApiKey("Laptop", "machine-12345678");
    const other = await mod.apiKeysRepo.createApiKey("Other", "machine-12345678");
    const at = (hoursAgo) => new Date(now.getTime() - hoursAgo * 3600000).toISOString();
    ["m1", "m2", "m3", "m4", "m5"].forEach((model, i) => {
      for (const hours of [0, 5, 23, 24, 100, 500]) insertUsage(db, { apiKey: apiKey.key, model, provider: i % 2 ? "openai" : "anthropic", cost: 5 - i, input: 100, output: 10, timestamp: at(hours) });
    });
    insertUsage(db, { apiKey: apiKey.key, model: "m1", provider: "openai", cost: 1, input: 7, output: 3, timestamp: at(1) });
    insertUsage(db, { apiKey: other.key, model: "m9", cost: 99, timestamp: at(1) });

    for (const [period, points, requests, first, bucket] of [
      ["24h", 24, 16, "2026-12-09T15:00:00.000Z", "hour"], ["7d", 7, 26, "2026-12-04T00:00:00.000Z", "day"], ["30d", 30, 31, "2026-11-11T00:00:00.000Z", "day"],
    ]) {
      const usage = await mod.service.getShareUsage(apiKey, period, { now });
      expect(usage).toMatchObject({ period, bucket, seriesModels: ["m1", "m2", "m3", "m4"] });
      expect(usage.series).toHaveLength(points);
      expect(usage.series[0].t).toBe(first);
      expect(usage.totals.requests).toBe(requests);
      expect(usage.totals.tokens).toBe(usage.totals.inputTokens + usage.totals.outputTokens);
      for (const field of ["requests", "tokens", "cost"]) {
        const sum = usage.series.reduce((acc, point) => acc + point[field], 0);
        const parts = usage.series.reduce((acc, point) => acc + point.other[field] + Object.values(point.models).reduce((a, m) => a + m[field], 0), 0);
        expect(sum).toBeCloseTo(usage.totals[field], 5);
        expect(parts).toBeCloseTo(usage.totals[field], 5);
      }
      expect(usage.series.some((point) => point.other.requests > 0)).toBe(true);
      expect(usage.models.filter((row) => row.model === "m1")).toHaveLength(2);
      expect(JSON.stringify(usage)).not.toContain("m9");
    }
    expect((await mod.service.getShareUsage(apiKey, "constructor", { now })).period).toBe("24h");
  });
});

describe("models through a share link", () => {
  async function setup({ connections = true, owner = null } = {}) {
    const mod = await load();
    const modelsRoute = await import("../../src/app/api/share/[id]/models/route.js");
    const connectionsRepo = await import("@/lib/db/repos/connectionsRepo.js");
    const combosRepo = await import("@/lib/db/repos/combosRepo.js");
    if (connections) {
      await connectionsRepo.createProviderConnection({ provider: "openai", authType: "apikey", name: "openai-account", apiKey: "sk-upstream-secret" });
      await connectionsRepo.createProviderConnection({ provider: "anthropic", authType: "apikey", name: "anthropic-account", apiKey: "sk-ant-upstream-secret" });
      await connectionsRepo.createProviderConnection({
        provider: "openai-compatible-chat-11111111-2222-3333-4444-555555555555", authType: "apikey", name: "node-account",
        apiKey: "sk-node-secret", providerSpecificData: { prefix: "node", baseUrl: "http://upstream.invalid/v1" },
      });
    }
    await combosRepo.createCombo({ name: "mixed", models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-6"] });
    await combosRepo.createCombo({ name: "claude-only", models: ["anthropic/claude-sonnet-4-6"] });
    await combosRepo.createCombo({ name: "nested", models: ["claude-only"] });
    await combosRepo.createCombo({ name: "empty", models: [] });
    const user = owner ? await mod.usersRepo.createUser(owner) : null;
    const apiKey = await mod.apiKeysRepo.createApiKey("Shared", "machine-12345678", user?.id);
    const link = await createAdminLink(mod, apiKey.id);
    const read = async () => {
      const res = await modelsRoute.GET(shareRequest(link.id, "models", link.secret), ctx(link.id));
      return { status: res.status, body: await res.json() };
    };
    const update = (data) => mod.apiKeysRepo.updateApiKey(apiKey.id, data);
    return { mod, apiKey, link, modelsRoute, read, update };
  }

  let fetchSpy;
  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  });
  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("lists model ids and combo names only, and nothing without the right secret", async () => {
    const { apiKey, link, modelsRoute, read } = await setup();
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(Object.keys(body.data)).toEqual(["models"]);
    expect(body.data.models).toEqual(expect.arrayContaining(["mixed", "claude-only", "nested", "openai/gpt-4o"]));
    expect(body.data.models).not.toContain("empty");
    const text = JSON.stringify(body);
    for (const hidden of [apiKey.key, "upstream-secret", "sk-node", "-account", "11111111-2222"]) expect(text).not.toContain(hidden);

    const wrong = await modelsRoute.GET(shareRequest(link.id, "models", "wrong"), ctx(link.id));
    expect(wrong.status).toBe(404);
  });

  it("follows the key's allow list and keeps an empty one empty", async () => {
    const { read, update } = await setup();
    await update({ access: { restricted: true, allow: [] } });
    expect((await read()).body.data.models).toEqual([]);
    await update({ access: { restricted: true, allow: ["mixed", "openai/gpt-4o"] } });
    expect((await read()).body.data.models.sort()).toEqual(["mixed", "openai/gpt-4o"]);
  });

  it("lists explicitly allowed compatible models without querying the upstream", async () => {
    const { read, update } = await setup();
    const { createProviderNode } = await import("@/lib/db/repos/nodesRepo.js");
    await createProviderNode({
      id: "openai-compatible-chat-11111111-2222-3333-4444-555555555555", type: "openai-compatible",
      name: "Custom", prefix: "node", apiType: "chat", baseUrl: "https://upstream.invalid/v1",
    });
    await update({ access: { restricted: true, allow: ["node/vendor/private-model"] } });
    expect((await read()).body.data.models).toEqual(["node/vendor/private-model"]);
  });

  it("shows only the forced model, and only while the key may call it", async () => {
    const { read, update } = await setup();
    await update({ forceModel: "claude-only" });
    expect((await read()).body.data.models).toEqual(["claude-only"]);
    await update({ access: { restricted: true, allow: ["mixed"] } });
    expect((await read()).body.data.models).toEqual([]);
  });

  it("applies the account's blocked providers, keeping combos with an allowed path", async () => {
    const limits = { rules: [], blocked: { providers: ["anthropic"], models: [] }, allowOnly: { providers: [], models: [] } };
    const { read, update } = await setup({ owner: { username: "acct-models", limits } });
    const { models } = (await read()).body.data;
    expect(models).toContain("mixed");
    expect(models).toContain("openai/gpt-4o");
    expect(models).not.toContain("claude-only");
    expect(models).not.toContain("nested");
    expect(models.some((id) => id.startsWith("anthropic/"))).toBe(false);
    await update({ forceModel: "claude-only" });
    expect((await read()).body.data.models).toEqual([]);
  });

  it("never falls back to the static catalog without accounts", async () => {
    const { read } = await setup({ connections: false });
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body.data.models).not.toContain("mixed");
    expect(body.data.models.some((id) => /^(openai|anthropic|cc|cx)\//.test(id))).toBe(false);
  });
});
