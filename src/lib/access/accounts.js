import {
  listUsers,
  getUserById,
  getUserByUsername,
  keyUsageMap,
  createUser,
  updateUser,
  deleteAccountUser,
} from "../db/repos/usersRepo.js";
import {
  getApiKeys,
  getApiKeysByOwner,
  getApiKeyById,
  createApiKey,
  updateApiKey,
} from "../db/repos/apiKeysRepo.js";
import { listPlans, getPlanById } from "../db/repos/plansRepo.js";
import { usageSnapshotForUser } from "./enforce.js";
import { normalizeLimits, roundUsd, windowStartIso } from "./limits.js";
import {
  parseLimits,
  parseName,
  parseNote,
  parseUsername,
  parsePassword,
  parseTokenLimit,
  parseProviderLimits,
} from "./validate.js";
import { getConsistentMachineId } from "@/shared/utils/machineId";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function maskSecret(secret) {
  const value = String(secret || "");
  if (value.length < 12) return "********";
  return `${value.slice(0, 7)}...${value.slice(-4)}`;
}

export function usernameFromName(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export function serializeKey(key, usage) {
  return {
    id: key.id,
    name: key.name,
    maskedKey: maskSecret(key.key),
    isActive: !!key.isActive,
    requestLimit: Number.isInteger(key.requestLimit) ? key.requestLimit : null,
    createdAt: key.createdAt,
    lastUsed: usage?.lastUsed || null,
    monthSpend: roundUsd(usage?.cost || 0),
    ownerUserId: key.ownerUserId || null,
  };
}

export function serializeTemplate(plan) {
  return {
    id: plan.id,
    name: plan.name,
    limits: normalizeLimits(plan.limits),
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

function serializeAccount(user, keys, snapshot, usageMap) {
  const normalized = normalizeLimits(user.limits);
  const keyRows = keys.map((key) => serializeKey(key, usageMap[key.key]));
  return {
    id: user.id,
    username: user.username,
    name: user.displayName || user.username,
    displayName: user.displayName || null,
    note: user.note || null,
    planId: user.planId || null,
    isActive: user.isActive,
    loginEnabled: user.loginEnabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    limits: normalized,
    snapshot,
    spend: snapshot.spend,
    monthSpend: snapshot.spend.month,
    keys: keyRows,
    keysActive: keyRows.filter((key) => key.isActive).length,
  };
}

export async function listTemplates() {
  return (await listPlans()).map(serializeTemplate);
}

export async function getAccountById(id) {
  const user = await getUserById(id);
  if (!user || user.role === "admin") return null;
  const keys = await getApiKeysByOwner(user.id);
  const usageMap = await keyUsageMap(keys.map((key) => key.key), windowStartIso("month"));
  const snapshot = await usageSnapshotForUser(user);
  return serializeAccount(user, keys, snapshot, usageMap);
}

export async function listAccountsData() {
  const [users, plans, allKeys] = await Promise.all([listUsers(), listPlans(), getApiKeys()]);
  const monthSince = windowStartIso("month");
  const usageMap = await keyUsageMap(allKeys.map((key) => key.key), monthSince);
  const accounts = [];
  for (const user of users.filter((item) => item.role !== "admin")) {
    const keys = allKeys.filter((key) => key.ownerUserId === user.id);
    const snapshot = await usageSnapshotForUser(user);
    accounts.push(serializeAccount(user, keys, snapshot, usageMap));
  }
  const unassignedKeys = allKeys
    .filter((key) => !key.ownerUserId)
    .map((key) => serializeKey(key, usageMap[key.key]));
  return { accounts, unassignedKeys, templates: plans.map(serializeTemplate) };
}

async function resolveTemplateLimits(templateId) {
  if (templateId === null || templateId === undefined || templateId === "") return null;
  if (typeof templateId !== "string" || !UUID.test(templateId)) throw new Error("Invalid template");
  const template = await getPlanById(templateId);
  if (!template) throw new Error("Invalid template");
  return { template, limits: parseLimits(template.limits ?? null) };
}

export async function createAccount(body = {}) {
  const displayName = parseName(body.name);
  const rawUsername = typeof body.username === "string" ? body.username.trim() : "";
  const username = parseUsername(rawUsername || usernameFromName(displayName));
  if (await getUserByUsername(username)) throw new Error("Username already exists");

  let templateId = null;
  let limits;
  if (body.limits !== undefined && body.limits !== null) {
    limits = parseLimits(body.limits);
  } else {
    const resolved = await resolveTemplateLimits(body.templateId);
    templateId = resolved?.template?.id || null;
    limits = resolved ? resolved.limits : parseLimits(null);
  }

  const loginEnabled = !!body.loginEnabled;
  const password = loginEnabled ? parsePassword(body.password) : null;

  const user = await createUser({
    username,
    displayName,
    password,
    loginEnabled,
    planId: templateId,
    limits,
  });

  let key = null;
  if (body.createKey !== false) {
    const keyName = body.keyName !== undefined && body.keyName !== null && String(body.keyName).trim()
      ? parseName(body.keyName)
      : displayName;
    const machineId = await getConsistentMachineId();
    const created = await createApiKey(keyName, machineId, user.id);
    key = {
      id: created.id,
      name: created.name,
      key: created.key,
      isActive: true,
      createdAt: created.createdAt,
    };
  }

  const account = await getAccountById(user.id);
  return { account, key };
}

export async function updateAccount(id, body = {}) {
  const existing = await getUserById(id);
  if (!existing) return { status: 404, error: "Account not found" };
  if (existing.role === "admin") return { status: 400, error: "Admin account cannot be edited here" };

  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const patch = {};

  if (has("name")) patch.displayName = parseName(body.name);
  else if (has("displayName")) patch.displayName = parseName(body.displayName);
  if (has("note")) patch.note = parseNote(body.note);
  if (has("isActive")) patch.isActive = !!body.isActive;
  if (has("limits")) patch.limits = parseLimits(body.limits);
  if (has("planId")) {
    if (body.planId === null || body.planId === "") {
      patch.planId = null;
    } else {
      if (typeof body.planId !== "string" || !UUID.test(body.planId)) return { status: 400, error: "Invalid template" };
      const template = await getPlanById(body.planId);
      if (!template) return { status: 400, error: "Invalid template" };
      patch.planId = template.id;
      if (!has("limits")) patch.limits = parseLimits(template.limits ?? null);
    }
  }
  if (has("tokenLimit")) patch.tokenLimit = parseTokenLimit(body.tokenLimit, { allowUnlimited: true });
  if (has("providerLimits")) patch.providerLimits = parseProviderLimits(body.providerLimits, { allowNull: true });
  if (has("loginEnabled")) patch.loginEnabled = !!body.loginEnabled;

  const hasPassword = has("password") && body.password !== undefined && body.password !== null && body.password !== "";
  const password = hasPassword ? parsePassword(body.password) : undefined;
  if (patch.loginEnabled === true && !existing.loginEnabled && !password) {
    return { status: 400, error: "Password is required to enable login" };
  }

  const updated = await updateUser(id, patch, password);
  if (!updated) return { status: 404, error: "Account not found" };
  if (updated.error) return { status: 400, error: updated.error };
  return { account: await getAccountById(id) };
}

export async function deleteAccount(id) {
  const existing = await getUserById(id);
  if (!existing) return { status: 404, error: "Account not found" };
  if (existing.role === "admin") return { status: 400, error: "Admin account cannot be deleted" };
  const ok = await deleteAccountUser(id);
  if (!ok) return { status: 404, error: "Account not found" };
  return { id };
}

export async function createKeyForAccount(accountId, body = {}) {
  const account = await getUserById(accountId);
  if (!account || account.role === "admin") return { status: 404, error: "Account not found" };
  const name = parseName(body.name);
  const machineId = await getConsistentMachineId();
  const created = await createApiKey(name, machineId, account.id);
  return {
    key: {
      id: created.id,
      name: created.name,
      key: created.key,
      isActive: true,
      createdAt: created.createdAt,
    },
  };
}

export async function assignKey(accountId, keyId) {
  const account = await getUserById(accountId);
  if (!account || account.role === "admin") return { status: 404, error: "Account not found" };
  if (!keyId || typeof keyId !== "string") return { status: 400, error: "Key is required" };
  const key = await getApiKeyById(keyId);
  if (!key) return { status: 404, error: "Key not found" };
  if (key.ownerUserId) return { status: 409, error: "Key already belongs to an account" };
  await updateApiKey(key.id, { ownerUserId: account.id });
  return { account: await getAccountById(account.id), key: serializeKey({ ...key, ownerUserId: account.id }, { cost: 0, lastUsed: null }) };
}

export async function unassignKey(accountId, keyId) {
  const account = await getUserById(accountId);
  if (!account || account.role === "admin") return { status: 404, error: "Account not found" };
  const key = await getApiKeyById(keyId);
  if (!key || key.ownerUserId !== account.id) return { status: 404, error: "Key not found" };
  await updateApiKey(key.id, { ownerUserId: null });
  return { account: await getAccountById(account.id) };
}
