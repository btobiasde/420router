import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from "vitest";

const state = vi.hoisted(() => ({
  tokens: new Map(),
  tokenSeq: 0,
  cookieValue: null,
}));

vi.mock("bcryptjs", () => {
  const hash = async (pw) => `hash:${pw}`;
  const hashSync = (pw) => `hash:${pw}`;
  const compare = async (pw, hashed) => hashed === `hash:${pw}`;
  return { default: { hash, hashSync, compare }, hash, hashSync, compare };
});

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ status: init?.status || 200, body }),
    next: () => ({ status: 200, next: true }),
    redirect: (url) => ({ status: 307, url: String(url) }),
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name) => (name === "auth_token" && state.cookieValue ? { value: state.cookieValue } : undefined),
  }),
}));

vi.mock("@/lib/auth/dashboardSession", () => ({
  getDashboardAuthSession: async (token) => (token ? state.tokens.get(token) || null : null),
  verifyDashboardAuthToken: async (token) => (token ? state.tokens.has(token) : false),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireLogin: true }),
  validateApiKey: async () => true,
  getApiKeyById: async () => null,
}));

vi.mock("@/shared/utils/machineId", () => ({
  getConsistentMachineId: async () => "machine-id",
}));

vi.mock("../../src/lib/db/repos/apiKeysRepo.js", async () => {
  const { getAdapter } = await import("../../src/lib/db/driver.js");
  const toKey = (row) => row
    ? {
        id: row.id,
        key: row.key,
        name: row.name,
        isActive: row.isActive === 1 || row.isActive === true,
        ownerUserId: row.ownerUserId || null,
        requestLimit: null,
      }
    : null;
  return {
    getApiKeyBySecret: async (key) => {
      if (!key) return null;
      const db = await getAdapter();
      return toKey(db.get(`SELECT * FROM apiKeys WHERE key = ?`, [key]));
    },
    getApiKeyById: async (id) => {
      if (!id) return null;
      const db = await getAdapter();
      return toKey(db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]));
    },
    getApiKeys: async () => {
      const db = await getAdapter();
      return db.all(`SELECT * FROM apiKeys`).map(toKey);
    },
    getApiKeysByOwner: async (ownerUserId) => {
      const db = await getAdapter();
      return db.all(`SELECT * FROM apiKeys WHERE ownerUserId = ?`, [ownerUserId]).map(toKey);
    },
  };
});

vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

let tempDir;
let adapter;
let usersRepo;
let userAdmin;
let usersAdminRoute;
let usersAdminIdRoute;
let auditRoute;
let currentUser;
let dashboardGuard;
let enforce;
let limits;

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9r-users-admin-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  const { getAdapter } = await import("../../src/lib/db/driver.js");
  adapter = await getAdapter();
  usersRepo = await import("../../src/lib/db/repos/usersRepo.js");
  userAdmin = await import("../../src/lib/access/userAdmin.js");
  usersAdminRoute = await import("../../src/app/api/access/users-admin/route.js");
  usersAdminIdRoute = await import("../../src/app/api/access/users-admin/[id]/route.js");
  auditRoute = await import("../../src/app/api/access/audit/route.js");
  currentUser = await import("../../src/lib/auth/currentUser.js");
  dashboardGuard = await import("../../src/dashboardGuard.js");
  enforce = await import("../../src/lib/access/enforce.js");
  limits = await import("../../src/lib/access/limits.js");
}, 60000);

afterAll(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
  state.tokens.clear();
  state.tokenSeq = 0;
  state.cookieValue = null;
  adapter.run(`DELETE FROM access_audit`);
  adapter.run(`DELETE FROM apiKeys`);
  adapter.run(`DELETE FROM usageHistory`);
  adapter.run(`DELETE FROM users`);
  adapter.run(`DELETE FROM plans`);
  enforce.clearAccessUsageCache();
});

function issueToken(claims) {
  state.tokenSeq += 1;
  const token = `tok-${state.tokenSeq}`;
  state.tokens.set(token, { authenticated: true, ...claims });
  state.cookieValue = token;
  return token;
}

function loginAs(user, overrides = {}) {
  return issueToken({
    userId: user.id,
    role: user.role,
    username: user.username,
    sv: user.sessionVersion ?? 0,
    ...overrides,
  });
}

async function seedUser({
  username,
  role = "user",
  isActive = 1,
  loginEnabled = 1,
  limitsValue = null,
  planId = null,
  discordId = null,
}) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  adapter.run(
    `INSERT INTO users(id, username, passwordHash, role, planId, isActive, tokenLimit, providerLimits, displayName, note, loginEnabled, limits, discordId, createdAt, updatedAt, lastLoginAt, sessionVersion)
     VALUES(?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, ?, ?, ?, ?, NULL, 0)`,
    [
      id,
      username,
      `hash:secret123`,
      role,
      planId,
      isActive,
      username,
      loginEnabled,
      limitsValue == null ? null : JSON.stringify(limitsValue),
      discordId,
      now,
      now,
    ]
  );
  return usersRepo.getUserById(id);
}

function seedKey({ ownerUserId, key = "sk-test-key", isActive = 1 }) {
  const id = crypto.randomUUID();
  adapter.run(
    `INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt, ownerUserId) VALUES(?, ?, ?, ?, ?, ?, ?)`,
    [id, key, "test", "machine-id", isActive, new Date().toISOString(), ownerUserId]
  );
  return id;
}

function jsonRequest(body) {
  return { json: async () => body };
}

function params(id) {
  return { params: Promise.resolve({ id }) };
}

function guardRequest(token, pathname, headers = {}) {
  return {
    method: "GET",
    nextUrl: { pathname, searchParams: new URL(`http://localhost${pathname}`).searchParams },
    headers: new Headers(headers),
    cookies: { get: vi.fn(() => (token ? { value: token } : undefined)) },
    url: `http://localhost${pathname}`,
  };
}

describe("users-admin routes require an admin session", () => {
  it("returns 403 for a non-admin session on every users-admin route", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    const bob = await seedUser({ username: "bob", role: "user", loginEnabled: 1 });
    loginAs(bob);

    expect((await usersAdminRoute.GET()).status).toBe(403);
    expect((await usersAdminRoute.POST(jsonRequest({ username: "eve", password: "secret123" }))).status).toBe(403);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ displayName: "Hacked" }), params(root.id))).status).toBe(403);
    expect((await usersAdminIdRoute.DELETE({}, params(root.id))).status).toBe(403);
    expect((await auditRoute.GET({ url: "http://localhost/api/access/audit?limit=50" })).status).toBe(403);
    expect(await usersRepo.getUserById(bob.id)).not.toBeNull();
  });
});

describe("last-admin and self protection", () => {
  it("rejects demoting, locking or deleting the last active admin with 409", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    issueToken({ role: "admin", username: "legacy" });

    const demote = await usersAdminIdRoute.PATCH(jsonRequest({ role: "user" }), params(root.id));
    expect(demote.status).toBe(409);
    expect(demote.body.message).toBe("At least one active admin must remain");

    const lock = await usersAdminIdRoute.PATCH(jsonRequest({ isActive: false }), params(root.id));
    expect(lock.status).toBe(409);

    const remove = await usersAdminIdRoute.DELETE({}, params(root.id));
    expect(remove.status).toBe(409);

    expect((await usersRepo.getUserById(root.id)).role).toBe("admin");
    expect((await usersRepo.getUserById(root.id)).isActive).toBe(true);
  });

  it("rejects locking, demoting or deleting yourself with 409", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    await seedUser({ username: "second", role: "admin" });
    loginAs(root);

    for (const response of [
      await usersAdminIdRoute.PATCH(jsonRequest({ isActive: false }), params(root.id)),
      await usersAdminIdRoute.PATCH(jsonRequest({ role: "user" }), params(root.id)),
      await usersAdminIdRoute.DELETE({}, params(root.id)),
    ]) {
      expect(response.status).toBe(409);
      expect(response.body.message).toBe("You cannot lock, demote or delete your own account");
    }
  });
});

describe("session invalidation", () => {
  it("lock bumps sessionVersion and rejects the old token in readSession and sessionRole", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    const bob = await seedUser({ username: "bob", role: "user", loginEnabled: 1 });
    const oldToken = loginAs(bob);
    state.cookieValue = oldToken;
    expect((await currentUser.readSession())?.role).toBe("user");

    loginAs(root);
    const lock = await usersAdminIdRoute.PATCH(jsonRequest({ isActive: false }), params(bob.id));
    expect(lock.status).toBe(200);
    expect(lock.body.data.user.isActive).toBe(false);
    const locked = await usersRepo.getUserById(bob.id);
    expect(locked.sessionVersion).toBe(1);

    state.cookieValue = oldToken;
    expect(await currentUser.readSession()).toBeNull();
    expect((await dashboardGuard.proxy(guardRequest(oldToken, "/api/keys"))).status).toBe(401);

    const lockedToken = issueToken({ userId: bob.id, role: "user", username: bob.username, sv: locked.sessionVersion });
    state.cookieValue = lockedToken;
    expect(await currentUser.readSession()).toBeNull();

    loginAs(root);
    const unlock = await usersAdminIdRoute.PATCH(jsonRequest({ isActive: true }), params(bob.id));
    expect(unlock.status).toBe(200);
    const unlocked = await usersRepo.getUserById(bob.id);
    expect(unlocked.sessionVersion).toBe(1);

    state.cookieValue = oldToken;
    expect(await currentUser.readSession()).toBeNull();
    expect((await dashboardGuard.proxy(guardRequest(oldToken, "/api/keys"))).status).toBe(401);

    const freshToken = issueToken({ userId: bob.id, role: "user", username: bob.username, sv: unlocked.sessionVersion });
    state.cookieValue = freshToken;
    expect((await currentUser.readSession())?.role).toBe("user");
    const freshResponse = await dashboardGuard.proxy(guardRequest(freshToken, "/api/keys"));
    expect(freshResponse).toEqual({ status: 200, next: true });
  });

  it("password reset and login disable bump sessionVersion too", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    const bob = await seedUser({ username: "bob", role: "user", loginEnabled: 1 });
    loginAs(root);

    const reset = await usersAdminIdRoute.PATCH(jsonRequest({ password: "newpass123" }), params(bob.id));
    expect(reset.status).toBe(200);
    expect(reset.body.data.user.loginEnabled).toBe(true);
    const afterReset = await usersRepo.getUserById(bob.id);
    expect(afterReset.sessionVersion).toBe(1);
    const tokenAfterReset = loginAs(bob, { sv: 1 });
    loginAs(root);

    const disable = await usersAdminIdRoute.PATCH(jsonRequest({ loginEnabled: false }), params(bob.id));
    expect(disable.status).toBe(200);
    const afterDisable = await usersRepo.getUserById(bob.id);
    expect(afterDisable.sessionVersion).toBe(2);
    state.cookieValue = tokenAfterReset;
    expect(await currentUser.readSession()).toBeNull();
    expect((await dashboardGuard.proxy(guardRequest(tokenAfterReset, "/api/keys"))).status).toBe(401);
  });
});

describe("API key enforcement", () => {
  it("rejects keys of a locked user with 403", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    const bob = await seedUser({ username: "bob", role: "user", loginEnabled: 1 });
    seedKey({ ownerUserId: bob.id, key: "sk-bob-key" });
    expect(await enforce.accessDenialForSecret("sk-bob-key")).toBeNull();

    loginAs(root);
    const lock = await usersAdminIdRoute.PATCH(jsonRequest({ isActive: false }), params(bob.id));
    expect(lock.status).toBe(200);

    const denial = await enforce.accessDenialForSecret("sk-bob-key");
    expect(denial).toEqual({ status: 403, message: "Account disabled" });
  });

  it("admin demoted to user is immediately limited and token role admin is ignored", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    const ops = await seedUser({ username: "ops", role: "admin" });
    seedKey({ ownerUserId: ops.id, key: "sk-ops-key" });
    loginAs(root);

    const limitRule = [{ scope: "all", target: "", amount: 1, period: "month" }];
    const limitsPayload = {
      rules: limitRule,
      blocked: { providers: [], models: [] },
      allowOnly: { providers: [], models: [] },
    };
    const demote = await usersAdminIdRoute.PATCH(
      jsonRequest({ role: "user", limits: limitsPayload }),
      params(ops.id)
    );
    expect(demote.status).toBe(200);
    expect(demote.body.data.user.role).toBe("user");
    const updated = await usersRepo.getUserById(ops.id);
    expect(updated.role).toBe("user");
    expect(updated.sessionVersion).toBe(1);

    const staleRoleToken = issueToken({ userId: ops.id, role: "admin", username: ops.username, sv: updated.sessionVersion });
    state.cookieValue = staleRoleToken;
    expect((await currentUser.readSession())?.role).toBe("user");
    const settingsResponse = await dashboardGuard.proxy(guardRequest(staleRoleToken, "/api/settings"));
    expect(settingsResponse.status).toBe(403);

    adapter.run(
      `INSERT INTO usageHistory(timestamp, provider, model, apiKey, cost) VALUES(?, ?, ?, ?, ?)`,
      [new Date().toISOString(), "claude", "claude-test", "sk-ops-key", 2]
    );
    enforce.clearAccessUsageCache();
    const denial = await enforce.accessDenialForSecret("sk-ops-key");
    expect(denial?.status).toBe(429);
    expect(denial?.message).toMatch(/Monthly limit reached/);
  });
});

describe("audit log", () => {
  it("writes audit entries for user changes and returns them newest first", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    loginAs(root);

    const created = await usersAdminRoute.POST(jsonRequest({
      username: "bob",
      displayName: "Bob",
      role: "user",
      password: "secret123",
    }));
    expect(created.status).toBe(201);
    const bobId = created.body.data.user.id;

    expect((await usersAdminIdRoute.PATCH(jsonRequest({ username: "bobby" }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ password: "newpass123" }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ loginEnabled: false }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ isActive: false }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ isActive: true }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ discordId: "987654321098765432" }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.PATCH(jsonRequest({ role: "admin" }), params(bobId))).status).toBe(200);
    expect((await usersAdminIdRoute.DELETE({}, params(bobId))).status).toBe(200);

    const auditResponse = await auditRoute.GET({ url: "http://localhost/api/access/audit?limit=50" });
    expect(auditResponse.status).toBe(200);
    const entries = auditResponse.body.data.entries;
    const actions = entries.map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining([
      "user_created",
      "username_changed",
      "password_reset",
      "login_disabled",
      "locked",
      "unlocked",
      "discord_changed",
      "role_changed",
      "user_deleted",
    ]));
    expect(entries[0].action).toBe("user_deleted");
    expect(entries[0].actorUsername).toBe("root");
    expect(entries[0].targetUsername).toBe("bobby");
    const roleEntry = entries.find((entry) => entry.action === "role_changed");
    expect(roleEntry.detail).toBe("user->admin");
    const usernameEntry = entries.find((entry) => entry.action === "username_changed");
    expect(usernameEntry.detail).toBe("bob->bobby");
    const deletedUser = entries.find((entry) => entry.action === "user_deleted");
    expect(deletedUser.targetUsername).toBe("bobby");
    const createdEntry = entries.find((entry) => entry.action === "user_created");
    expect(createdEntry.targetUsername).toBe("bob");
    expect(entries).toHaveLength(9);
  });
});

describe("Discord ID validation and uniqueness", () => {
  it("rejects invalid formats and duplicates, saves and clears valid ids", async () => {
    const root = await seedUser({ username: "root", role: "admin" });
    const alice = await seedUser({ username: "alice", role: "user", discordId: "123456789012345678" });
    const bob = await seedUser({ username: "bob", role: "user" });
    loginAs(root);

    const tooShort = await usersAdminIdRoute.PATCH(jsonRequest({ discordId: "12345" }), params(bob.id));
    expect(tooShort.status).toBe(400);
    expect(tooShort.body.message).toBe("Discord ID must be 15-21 digits");

    const tooLong = await usersAdminIdRoute.PATCH(jsonRequest({ discordId: "1234567890123456789012" }), params(bob.id));
    expect(tooLong.status).toBe(400);

    const duplicate = await usersAdminIdRoute.PATCH(jsonRequest({ discordId: alice.discordId }), params(bob.id));
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe("Discord ID is already linked to another user");

    const saved = await usersAdminIdRoute.PATCH(jsonRequest({ discordId: "987654321098765432" }), params(bob.id));
    expect(saved.status).toBe(200);
    expect(saved.body.data.user.discordId).toBe("987654321098765432");
    expect((await usersRepo.getUserByDiscordId("987654321098765432")).id).toBe(bob.id);

    const cleared = await usersAdminIdRoute.PATCH(jsonRequest({ discordId: "" }), params(bob.id));
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.user.discordId).toBeNull();
  });
});
