import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { getAdapter } from "../driver.js";
import { usageSource } from "./usageRollup.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const LAST_USED_LOOKBACK_ROWS = 50;

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName || null,
    note: row.note || null,
    role: row.role !== "admin" && row.operator === 1 ? "operator" : row.role,
    planId: row.planId || null,
    isActive: row.isActive === 1 || row.isActive === true,
    loginEnabled: row.loginEnabled === 1 || row.loginEnabled === true,
    limits: row.limits == null || row.limits === "" ? null : (parseJson(row.limits, null) ?? null),
    tokenLimit: row.tokenLimit == null ? null : Number(row.tokenLimit),
    providerLimits: row.providerLimits == null ? null : (parseJson(row.providerLimits, {}) || {}),
    discordId: row.discordId || null,
    lastLoginAt: row.lastLoginAt || null,
    sessionVersion: Number(row.sessionVersion) || 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listUsers() {
  const db = await getAdapter();
  return db.all(`SELECT * FROM users ORDER BY username ASC`).map(publicUser);
}

export async function getUserById(id) {
  if (!id) return null;
  const db = await getAdapter();
  return publicUser(db.get(`SELECT * FROM users WHERE id = ?`, [id]));
}

export async function getUserByUsername(username) {
  if (!username) return null;
  const db = await getAdapter();
  return publicUser(db.get(`SELECT * FROM users WHERE username = ?`, [username]));
}

/** The admin behind the plain password login: the oldest active admin account. */
export async function getPrimaryAdmin() {
  const db = await getAdapter();
  return publicUser(db.get(`SELECT * FROM users WHERE role = 'admin' AND isActive = 1 ORDER BY createdAt ASC LIMIT 1`));
}

export async function getUserByDiscordId(discordId) {
  if (!discordId) return null;
  const db = await getAdapter();
  return publicUser(db.get(`SELECT * FROM users WHERE discordId = ?`, [String(discordId)]));
}

export async function setUserDiscordId(id, discordId) {
  if (!id) return false;
  const db = await getAdapter();
  const value = discordId ? String(discordId) : null;
  const res = db.run(`UPDATE users SET discordId = ?, updatedAt = ? WHERE id = ?`, [
    value,
    new Date().toISOString(),
    id,
  ]);
  return (res?.changes ?? 0) > 0;
}

let dummyHash = null;

async function dummyCompare(password) {
  if (!dummyHash) dummyHash = bcrypt.hashSync("access-timing-dummy", 10);
  await bcrypt.compare(password, dummyHash);
}

// Accounts without dashboard login store a random unusable hash; loginEnabled
// gates verification for everyone except the admin account.
export async function verifyUserPassword(username, password) {
  if (!username || typeof password !== "string" || !password) return null;
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM users WHERE username = ?`, [username]);
  if (!row) {
    await dummyCompare(password);
    return null;
  }
  const ok = await bcrypt.compare(password, row.passwordHash);
  if (!ok || !(row.isActive === 1 || row.isActive === true)) return null;
  if (row.role !== "admin" && !(row.loginEnabled === 1 || row.loginEnabled === true)) return null;
  return publicUser(row);
}

function unusablePasswordHash() {
  return bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 10);
}

export async function createUser({
  username,
  password = null,
  loginEnabled,
  displayName = null,
  note = null,
  planId = null,
  limits = null,
  tokenLimit = null,
  providerLimits = null,
  role = "user",
}) {
  const db = await getAdapter();
  const hasLogin = loginEnabled === undefined ? !!password : !!loginEnabled;
  if (hasLogin && !password) throw new Error("Password is required to enable login");
  const passwordHash = hasLogin ? await bcrypt.hash(password, 10) : unusablePasswordHash();
  const now = new Date().toISOString();
  const user = {
    id: crypto.randomUUID(),
    username,
    role: role === "admin" ? "admin" : "user",
    planId: planId || null,
    isActive: true,
    displayName: displayName || null,
    note: note || null,
    loginEnabled: hasLogin,
    limits,
    tokenLimit,
    providerLimits,
    createdAt: now,
    updatedAt: now,
  };
  db.run(
    `INSERT INTO users(id, username, passwordHash, role, planId, isActive, tokenLimit, providerLimits, displayName, note, loginEnabled, limits, createdAt, updatedAt, operator)
     VALUES(?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user.id,
      user.username,
      passwordHash,
      user.role,
      user.planId,
      user.tokenLimit,
      user.providerLimits == null ? null : stringifyJson(user.providerLimits),
      user.displayName,
      user.note,
      user.loginEnabled ? 1 : 0,
      user.limits == null ? null : stringifyJson(user.limits),
      user.createdAt,
      user.updatedAt,
      role === "operator" ? 1 : 0,
    ]
  );
  return getUserById(user.id);
}

export async function updateUser(id, patch = {}, password) {
  const db = await getAdapter();
  const current = db.get(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!current) return null;
  if (current.role === "admin") return { error: "Admin account cannot be edited here" };
  const has = (key) => Object.prototype.hasOwnProperty.call(patch, key);

  const currentLogin = current.loginEnabled === 1 || current.loginEnabled === true;
  let nextLogin = has("loginEnabled") ? !!patch.loginEnabled : currentLogin;
  if (password) {
    if (!has("loginEnabled")) nextLogin = true;
  } else if (nextLogin && !currentLogin) {
    return { error: "Password is required to enable login" };
  }

  let nextHash = current.passwordHash;
  if (nextLogin) {
    if (password) nextHash = await bcrypt.hash(password, 10);
  } else if (password || (has("loginEnabled") && currentLogin)) {
    nextHash = unusablePasswordHash();
  }

  const currentLimits = current.limits == null || current.limits === "" ? null : parseJson(current.limits, null);
  const next = {
    planId: has("planId") ? (patch.planId || null) : (current.planId || null),
    isActive: has("isActive") ? !!patch.isActive : (current.isActive === 1 || current.isActive === true),
    displayName: has("displayName") ? (patch.displayName || null) : (current.displayName || null),
    note: has("note") ? (patch.note || null) : (current.note || null),
    limits: has("limits") ? (patch.limits || null) : currentLimits,
    tokenLimit: has("tokenLimit")
      ? patch.tokenLimit
      : (current.tokenLimit == null ? null : Number(current.tokenLimit)),
    providerLimits: has("providerLimits")
      ? patch.providerLimits
      : (current.providerLimits == null ? null : (parseJson(current.providerLimits, {}) || {})),
    updatedAt: new Date().toISOString(),
  };
  const providerLimitsJson = next.providerLimits == null ? null : stringifyJson(next.providerLimits);
  const limitsJson = next.limits == null ? null : stringifyJson(next.limits);
  const wasActive = current.isActive === 1 || current.isActive === true;
  const bumpSession = (wasActive && !next.isActive) || (currentLogin && !nextLogin) || !!password;
  const nextVersion = (Number(current.sessionVersion) || 0) + (bumpSession ? 1 : 0);
  db.run(
    `UPDATE users SET planId = ?, isActive = ?, tokenLimit = ?, providerLimits = ?, displayName = ?, note = ?, loginEnabled = ?, limits = ?, passwordHash = ?, sessionVersion = ?, updatedAt = ? WHERE id = ?`,
    [
      next.planId,
      next.isActive ? 1 : 0,
      next.tokenLimit,
      providerLimitsJson,
      next.displayName,
      next.note,
      nextLogin ? 1 : 0,
      limitsJson,
      nextHash,
      nextVersion,
      next.updatedAt,
      id,
    ]
  );
  return getUserById(id);
}

export async function deleteAccountUser(id, { allowAdmin = false } = {}) {
  const db = await getAdapter();
  let deleted = false;
  db.transaction(() => {
    const row = db.get(`SELECT id, role FROM users WHERE id = ?`, [id]);
    if (!row || (!allowAdmin && row.role === "admin")) return;
    // Keys are detached and deactivated so a deleted account does not turn
    // its keys into unassigned, unlimited keys.
    const hasShareLinks = db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'share_links'`);
    if (hasShareLinks) {
      db.run(
        `UPDATE share_links SET revokedAt = ?, secretEnc = NULL WHERE revokedAt IS NULL AND apiKeyId IN (SELECT id FROM apiKeys WHERE ownerUserId = ?)`,
        [new Date().toISOString(), id]
      );
    }
    db.run(`UPDATE apiKeys SET ownerUserId = NULL, isActive = 0 WHERE ownerUserId = ?`, [id]);
    const res = db.run(`DELETE FROM users WHERE id = ?`, [id]);
    deleted = (res?.changes ?? 0) > 0;
  });
  return deleted;
}

export async function updateManagedUser(id, patch = {}, password, { bumpSession = false } = {}) {
  const db = await getAdapter();
  const current = db.get(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!current) return null;
  const has = (key) => Object.prototype.hasOwnProperty.call(patch, key);
  const currentRole = current.role === "admin" ? "admin" : "user";
  const currentLogin = current.loginEnabled === 1 || current.loginEnabled === true;
  const nextRole = has("role") ? (patch.role === "admin" ? "admin" : "user") : currentRole;
  const nextOperator = nextRole !== "admin" && (has("role") ? patch.role === "operator" : current.operator === 1);
  let nextLogin;
  if (nextRole === "admin") {
    nextLogin = true;
  } else if (has("loginEnabled")) {
    nextLogin = !!patch.loginEnabled;
  } else if (password) {
    nextLogin = true;
  } else if (currentRole === "admin") {
    nextLogin = true;
  } else {
    nextLogin = currentLogin;
  }
  if (nextRole !== "admin" && nextLogin && !currentLogin && !password && currentRole !== "admin") {
    return { error: "Password is required to enable login" };
  }
  let nextHash = current.passwordHash;
  if (password) {
    nextHash = await bcrypt.hash(password, 10);
  } else if (!nextLogin && (currentLogin || has("loginEnabled"))) {
    nextHash = unusablePasswordHash();
  }
  const currentLimits = current.limits == null || current.limits === "" ? null : parseJson(current.limits, null);
  const nextPlanId = nextRole === "admin" ? null : (has("planId") ? (patch.planId || null) : (current.planId || null));
  const nextLimits = nextRole === "admin" ? null : (has("limits") ? (patch.limits || null) : currentLimits);
  const nextActive = has("isActive") ? !!patch.isActive : (current.isActive === 1 || current.isActive === true);
  const nextDisplayName = has("displayName") ? (patch.displayName || null) : (current.displayName || null);
  const nextUsername = has("username") ? patch.username : current.username;
  const nextVersion = (Number(current.sessionVersion) || 0) + (bumpSession ? 1 : 0);
  db.run(
    `UPDATE users SET username = ?, role = ?, planId = ?, isActive = ?, displayName = ?, loginEnabled = ?, limits = ?, passwordHash = ?, sessionVersion = ?, updatedAt = ?, operator = ? WHERE id = ?`,
    [
      nextUsername,
      nextRole,
      nextPlanId,
      nextActive ? 1 : 0,
      nextDisplayName,
      nextLogin ? 1 : 0,
      nextLimits == null ? null : stringifyJson(nextLimits),
      nextHash,
      nextVersion,
      new Date().toISOString(),
      nextOperator ? 1 : 0,
      id,
    ]
  );
  return getUserById(id);
}

export async function touchLastLogin(id) {
  if (!id) return false;
  const db = await getAdapter();
  const res = db.run(`UPDATE users SET lastLoginAt = ? WHERE id = ?`, [new Date().toISOString(), id]);
  return (res?.changes ?? 0) > 0;
}

export async function bumpUserSessionVersion(id) {
  if (!id) return false;
  const db = await getAdapter();
  const res = db.run(`UPDATE users SET sessionVersion = COALESCE(sessionVersion, 0) + 1 WHERE id = ?`, [id]);
  return (res?.changes ?? 0) > 0;
}

export async function keyCountsByOwner() {
  const db = await getAdapter();
  const rows = db.all(`SELECT ownerUserId, COUNT(*) AS total FROM apiKeys WHERE ownerUserId IS NOT NULL GROUP BY ownerUserId`);
  const out = {};
  for (const row of rows) out[row.ownerUserId] = Number(row.total) || 0;
  return out;
}

export async function monthSpendByOwner(sinceIso) {
  const db = await getAdapter();
  const usage = usageSource(db, sinceIso);
  const rows = db.all(
    `SELECT k.ownerUserId AS ownerUserId, COALESCE(SUM(u.cost), 0) AS cost
     FROM (SELECT apiKey, SUM(cost) AS cost FROM ${usage.sql} GROUP BY apiKey) u
     JOIN apiKeys k ON k.key = u.apiKey
     WHERE k.ownerUserId IS NOT NULL
     GROUP BY k.ownerUserId`,
    usage.params
  );
  const out = {};
  for (const row of rows) out[row.ownerUserId] = Number(row.cost) || 0;
  return out;
}

export async function setUserPassword(id, password) {
  const db = await getAdapter();
  const res = db.run(
    `UPDATE users SET passwordHash = ?, updatedAt = ? WHERE id = ?`,
    [await bcrypt.hash(password, 10), new Date().toISOString(), id]
  );
  return (res?.changes ?? 0) > 0;
}

export async function countKeysForUser(userId) {
  const db = await getAdapter();
  const row = db.get(
    `SELECT SUM(CASE WHEN isActive = 1 THEN 1 ELSE 0 END) AS active, COUNT(*) AS total
     FROM apiKeys WHERE ownerUserId = ?`,
    [userId]
  );
  return { active: Number(row?.active || 0), total: Number(row?.total || 0) };
}

// Inactive keys stay in the sum so revoking a key does not reset spend limits.
export async function listKeySecretsForUser(userId) {
  const db = await getAdapter();
  return db.all(`SELECT key FROM apiKeys WHERE ownerUserId = ?`, [userId]).map((row) => row.key);
}

export async function sumUsageForKeys(keys, sinceIso) {
  if (!keys?.length) return {};
  const db = await getAdapter();
  const placeholders = keys.map(() => "?").join(", ");
  const rows = db.all(
    `SELECT COALESCE(provider, 'unknown') AS provider,
            COALESCE(SUM(promptTokens), 0) + COALESCE(SUM(completionTokens), 0) AS tokens
     FROM usageHistory
     WHERE timestamp >= ? AND apiKey IN (${placeholders})
     GROUP BY provider`,
    [sinceIso, ...keys]
  );
  const out = {};
  for (const row of rows) out[row.provider] = Number(row.tokens) || 0;
  return out;
}

function usageFilterSql(filter) {
  const where = [];
  const params = [];
  if (filter?.provider) {
    where.push("provider = ?");
    params.push(filter.provider);
  }
  if (filter?.model) {
    const suffix = `/${filter.model}`;
    const route = filter.route;
    where.push(`(model = ? OR (length(model) > ? AND substr(model, -?) = ?)${route ? " OR (provider = ? AND model = ?)" : ""})`);
    params.push(filter.model, suffix.length, suffix.length, suffix, ...(route ? [route.provider, route.model] : []));
  }
  return { where, params };
}

export async function sumCostForKeys(keys, sinceIso, filter = {}) {
  if (!keys?.length) return 0;
  const db = await getAdapter();
  const placeholders = keys.map(() => "?").join(", ");
  const { where, params } = usageFilterSql(filter);
  const clauses = [`apiKey IN (${placeholders})`, ...where];
  const usage = usageSource(db, sinceIso);
  const row = db.get(
    `SELECT COALESCE(SUM(cost), 0) AS cost FROM ${usage.sql} WHERE ${clauses.join(" AND ")}`,
    [...usage.params, ...keys, ...params]
  );
  return Number(row?.cost) || 0;
}

export async function spendBreakdownForKeys(keys, sinceIso, limit = 10) {
  if (!keys?.length) return { byProvider: [], byModel: [] };
  const db = await getAdapter();
  const usage = usageSource(db, sinceIso);
  const placeholders = keys.map(() => "?").join(", ");
  const byProvider = db.all(
    `SELECT provider, COALESCE(SUM(cost), 0) AS cost
     FROM ${usage.sql}
     WHERE apiKey IN (${placeholders})
     GROUP BY provider
     ORDER BY 2 DESC
     LIMIT ?`,
    [...usage.params, ...keys, limit]
  );
  const byModel = db.all(
    `SELECT provider, COALESCE(NULLIF(model, ''), 'unknown') AS model, COALESCE(SUM(cost), 0) AS cost
     FROM ${usage.sql}
     WHERE apiKey IN (${placeholders})
     GROUP BY provider, model
     ORDER BY 3 DESC
     LIMIT ?`,
    [...usage.params, ...keys, limit]
  );
  return {
    byProvider: byProvider.map((row) => ({ provider: row.provider, cost: Number(row.cost) || 0 })),
    byModel: byModel.map((row) => ({
      provider: row.provider,
      model: row.model,
      cost: Number(row.cost) || 0,
    })),
  };
}

export async function keyUsageMap(keys, sinceIso) {
  const out = {};
  if (!keys?.length) return out;
  const db = await getAdapter();
  const placeholders = keys.map(() => "?").join(", ");
  const usage = usageSource(db, sinceIso);
  const costs = db.all(
    `SELECT apiKey, COALESCE(SUM(cost), 0) AS cost
     FROM ${usage.sql}
     WHERE apiKey IN (${placeholders})
     GROUP BY apiKey`,
    [...usage.params, ...keys]
  );
  for (const row of costs) {
    out[row.apiKey] = { cost: Number(row.cost) || 0, lastUsed: null };
  }
  // Rows are appended in time order, so the newest timestamp of a key is among
  // its last inserted rows. Seeking those avoids a scan over the whole history.
  for (const key of keys) {
    const row = db.get(
      `SELECT MAX(timestamp) AS lastUsed
       FROM (SELECT timestamp FROM usageHistory WHERE apiKey = ? ORDER BY id DESC LIMIT ?)`,
      [key, LAST_USED_LOOKBACK_ROWS]
    );
    if (!row?.lastUsed) continue;
    if (!out[key]) out[key] = { cost: 0, lastUsed: null };
    out[key].lastUsed = row.lastUsed;
  }
  return out;
}

export async function listUsageProviderStats(sinceIso) {
  const db = await getAdapter();
  const usage = usageSource(db, sinceIso);
  return db.all(
    `SELECT provider, SUM(requests) AS requests, COALESCE(SUM(cost), 0) AS cost
     FROM ${usage.sql}
     GROUP BY provider
     ORDER BY 3 DESC, 2 DESC`,
    usage.params
  ).map((row) => ({
    provider: row.provider,
    requests: Number(row.requests) || 0,
    cost: Number(row.cost) || 0,
  }));
}

export async function listUsageModelStats(sinceIso, limit = 500) {
  const db = await getAdapter();
  const usage = usageSource(db, sinceIso);
  return db.all(
    `SELECT model, MAX(provider) AS provider, SUM(requests) AS requests, COALESCE(SUM(cost), 0) AS cost
     FROM ${usage.sql}
     WHERE model != ''
     GROUP BY model
     ORDER BY 4 DESC, 3 DESC
     LIMIT ?`,
    [...usage.params, limit]
  ).map((row) => ({
    model: row.model,
    provider: row.provider,
    requests: Number(row.requests) || 0,
    cost: Number(row.cost) || 0,
  }));
}
