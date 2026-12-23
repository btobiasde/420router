import { generateApiKeyWithMachine } from "@/shared/utils/apiKey";
import { getApiKeyById, getApiKeyBySecret } from "@/lib/db/repos/apiKeysRepo.js";
import { getUserById } from "@/lib/db/repos/usersRepo.js";
import { getProviderNodes } from "@/lib/db/repos/nodesRepo.js";
import { getAdapter } from "@/lib/db/driver.js";
import { parseJson } from "@/lib/db/helpers/jsonCol.js";
import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { usageSnapshotForUser, clearAccessUsageCache } from "@/lib/access/enforce.js";
import { listSessions } from "open-sse/services/liveSessions.js";
import {
  decryptShareSecret,
  encryptShareSecret,
  generateShareId,
  generateShareSecret,
  hashShareSecret,
  maskApiKey,
} from "./crypto.js";
import {
  getActiveShareLinkForApiKey,
  getShareLinkById,
  insertShareLink,
  listShareLinks,
  replaceApiKeySecret,
  revokeActiveShareLinksForApiKey,
  revokeShareLink,
  updateShareLinkExpiry,
} from "./repo.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_MIN_DAYS = 1;
const EXPIRY_MAX_DAYS = 365;
const RECENT_LIMIT = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INACTIVE_LIST_LIMIT = 50;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const USAGE_PERIODS = {
  today: { days: 1, series: false },
  "7d": { days: 7, series: true },
  "30d": { days: 30, series: true },
};

function utcDayStart(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function dayKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function dayLabel(date) {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function parseExpiresInDays(value) {
  if (value === null || value === undefined || value === "") return { ok: true, days: null };
  if (typeof value === "boolean" || typeof value === "object") return { ok: false };
  const days = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(days) || days < EXPIRY_MIN_DAYS || days > EXPIRY_MAX_DAYS) return { ok: false };
  return { ok: true, days };
}

const EXPIRY_MESSAGE = "expiresInDays must be a whole number from 1 to 365, or null";

function expiryDate(days, now) {
  return days === null ? null : new Date(now.getTime() + days * DAY_MS).toISOString();
}

export function linkMeta(link) {
  if (!link) return null;
  return {
    id: link.id,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt || null,
    lastUsedAt: link.lastUsedAt || null,
    canReveal: isLinkActive(link) && decryptShareSecret(link.secretEnc, link.id) !== null,
  };
}

function isLinkActive(link, now = new Date()) {
  return !link.revokedAt && (!link.expiresAt || Date.parse(link.expiresAt) > now.getTime());
}

function linkStatus(link, now) {
  if (link.revokedAt) return "revoked";
  if (!isLinkActive(link, now)) return "expired";
  return link.keyActive ? "active" : "paused";
}

export async function listShareLinkItems(now = new Date()) {
  const links = await listShareLinks({ inactiveLimit: INACTIVE_LIST_LIMIT, nowIso: now.toISOString() });
  return links.map((link) => ({
    ...linkMeta(link),
    apiKeyId: link.apiKeyId,
    keyName: link.keyName,
    ownerName: link.ownerName,
    revokedAt: link.revokedAt,
    status: linkStatus(link, now),
  }));
}

export async function revealShareSecret(id) {
  const link = await getShareLinkById(id);
  if (!link || !isLinkActive(link)) return { error: "Share link not found", status: 404 };
  const secret = decryptShareSecret(link.secretEnc, link.id);
  if (!secret) return { error: "This link cannot be shown until it has been opened once", status: 409 };
  return { secret };
}

export async function changeShareLinkExpiry(id, expiresInDays, now = new Date()) {
  const parsed = parseExpiresInDays(expiresInDays);
  if (!parsed.ok) return { error: EXPIRY_MESSAGE, status: 400 };
  if (!(await updateShareLinkExpiry(id, expiryDate(parsed.days, now), now.toISOString()))) {
    return { error: "Share link not found", status: 404 };
  }
  return { link: linkMeta(await getShareLinkById(id)) };
}

export async function createShareLink({ apiKeyId, expiresInDays = null } = {}, { createdBy = null, now = new Date() } = {}) {
  if (typeof apiKeyId !== "string" || !apiKeyId.trim()) return { error: "apiKeyId is required", status: 400 };
  const parsed = parseExpiresInDays(expiresInDays);
  if (!parsed.ok) return { error: EXPIRY_MESSAGE, status: 400 };

  const apiKey = await getApiKeyById(apiKeyId.trim());
  if (!apiKey) return { error: "Key not found", status: 404 };

  const nowIso = now.toISOString();
  const expiresAt = expiryDate(parsed.days, now);
  const secret = generateShareSecret();
  const id = generateShareId();
  const link = {
    id,
    apiKeyId: apiKey.id,
    secretHash: hashShareSecret(secret),
    secretEnc: encryptShareSecret(secret, id),
    createdAt: nowIso,
    createdBy: createdBy || null,
    expiresAt,
    revokedAt: null,
    lastUsedAt: null,
  };

  await revokeActiveShareLinksForApiKey(apiKey.id, nowIso);
  await insertShareLink(link);
  return { link, secret };
}

export async function getActiveShareLinkMeta(apiKeyId, now = new Date()) {
  const link = await getActiveShareLinkForApiKey(apiKeyId, now.toISOString());
  return linkMeta(link);
}

export async function revokeShareLinkById(id) {
  if (typeof id !== "string" || !id) return false;
  return revokeShareLink(id);
}

export function buildShareUrl(origin, id, secret) {
  return `${String(origin || "").replace(/\/+$/, "")}/share/${id}#${secret}`;
}

export async function regenerateShareKey(apiKey) {
  const current = await getApiKeyById(apiKey.id);
  if (!current) return null;
  let nextKey = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidate = generateApiKeyWithMachine(current.machineId || "share").key;
    const existing = await getApiKeyBySecret(candidate);
    if (!existing) {
      nextKey = candidate;
      break;
    }
  }
  if (!nextKey) throw new Error("Could not generate a unique key");
  const replaced = await replaceApiKeySecret(current.id, current.key, nextKey);
  if (!replaced) return null;
  clearAccessUsageCache();
  return { key: nextKey, maskedKey: maskApiKey(nextKey) };
}

function providerDisplayName(provider, nodeNames) {
  if (!provider) return null;
  if (nodeNames[provider]) return nodeNames[provider];
  if (UUID_RE.test(provider)) return null;
  return provider;
}

async function loadNodeNames() {
  try {
    const nodes = await getProviderNodes();
    const map = {};
    for (const node of nodes) {
      if (node?.id && node?.name) map[node.id] = node.name;
    }
    return map;
  } catch {
    return {};
  }
}

function rowTokens(row) {
  const tokens = parseJson(row.tokens, {}) || {};
  const inputTokens = tokens.prompt_tokens || tokens.input_tokens || row.promptTokens || 0;
  const outputTokens = tokens.completion_tokens || tokens.output_tokens || row.completionTokens || 0;
  return { inputTokens: Number(inputTokens) || 0, outputTokens: Number(outputTokens) || 0 };
}

export function normalizeUsagePeriod(period) {
  const value = String(period || "today").toLowerCase();
  return USAGE_PERIODS[value] ? value : "today";
}

export async function getShareUsage(apiKey, period = "today", { now = new Date() } = {}) {
  const normalized = normalizeUsagePeriod(period);
  const config = USAGE_PERIODS[normalized];
  const today = utcDayStart(now);
  const start = new Date(today.getTime() - (config.days - 1) * DAY_MS);
  const db = await getAdapter();
  const usage = usageSource(db, start.toISOString());
  const rows = db.all(
    `SELECT substr(bucket, 1, 10) AS day, provider, model, SUM(requests) AS requests,
            SUM(promptTokens) AS inputTokens, SUM(completionTokens) AS outputTokens, SUM(cost) AS cost
       FROM ${usage.sql}
      WHERE apiKey = ?
      GROUP BY 1, 2, 3`,
    [...usage.params, apiKey.key]
  );
  const nodeNames = await loadNodeNames();

  const totals = { requests: 0, inputTokens: 0, outputTokens: 0, tokens: 0, cost: 0 };
  const modelMap = new Map();
  const seriesMap = new Map();
  if (config.series) {
    for (let i = 0; i < config.days; i += 1) {
      const day = new Date(start.getTime() + i * DAY_MS);
      const key = dayKey(day);
      seriesMap.set(key, { date: key, label: dayLabel(day), requests: 0, tokens: 0, cost: 0 });
    }
  }

  for (const row of rows) {
    const { requests, inputTokens, outputTokens } = row;
    const provider = row.provider === "unknown" ? null : row.provider;
    const cost = Number(row.cost) || 0;
    const tokens = inputTokens + outputTokens;
    totals.requests += requests;
    totals.inputTokens += inputTokens;
    totals.outputTokens += outputTokens;
    totals.tokens += tokens;
    totals.cost += cost;

    const model = row.model || "unknown";
    const bucketKey = `${model}|${provider || ""}`;
    let bucket = modelMap.get(bucketKey);
    if (!bucket) {
      bucket = {
        model,
        provider: providerDisplayName(provider, nodeNames),
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cost: 0,
      };
      modelMap.set(bucketKey, bucket);
    }
    bucket.requests += requests;
    bucket.inputTokens += inputTokens;
    bucket.outputTokens += outputTokens;
    bucket.cost += cost;

    if (config.series) {
      const day = seriesMap.get(row.day);
      if (day) {
        day.requests += requests;
        day.tokens += tokens;
        day.cost += cost;
      }
    }
  }

  const models = [...modelMap.values()].sort((a, b) => b.cost - a.cost || b.requests - a.requests || a.model.localeCompare(b.model));
  return {
    period: normalized,
    totals: { ...totals, cost: Math.round(totals.cost * 1e6) / 1e6 },
    models: models.map((item) => ({ ...item, cost: Math.round(item.cost * 1e6) / 1e6 })),
    series: config.series ? [...seriesMap.values()] : [],
    generatedAt: now.toISOString(),
  };
}

export async function getShareSummary(apiKey, { now = new Date() } = {}) {
  let rules = [];
  if (apiKey.ownerUserId) {
    const owner = await getUserById(apiKey.ownerUserId);
    if (owner && owner.isActive && owner.role !== "admin") {
      const snapshot = await usageSnapshotForUser(owner, { now });
      rules = (snapshot.rules || []).map((rule) => ({
        scope: rule.scope,
        target: rule.target || "",
        period: rule.period,
        amount: rule.amount,
        used: rule.used,
        remaining: rule.remaining,
        pct: rule.pct,
        resetsAt: rule.resetsAt,
      }));
    }
  }
  return {
    name: apiKey.name || "API key",
    maskedKey: maskApiKey(apiKey.key),
    isActive: !!apiKey.isActive,
    createdAt: apiKey.createdAt || null,
    limits: rules,
  };
}

export function getShareKey(apiKey) {
  return { key: apiKey.key, maskedKey: maskApiKey(apiKey.key) };
}

function countInFlightForKey(apiKeyId) {
  let total = 0;
  for (const session of listSessions()) {
    if (session.apiKeyId === apiKeyId && session.inFlight > 0) total += session.inFlight;
  }
  return total;
}

export async function getShareLive(apiKey, { now = new Date() } = {}) {
  const db = await getAdapter();
  const nodeNames = await loadNodeNames();
  const rows = db.all(
    `SELECT timestamp, provider, model, promptTokens, completionTokens, cost, status, tokens, meta
       FROM usageHistory
      WHERE apiKey = ?
      ORDER BY id DESC
      LIMIT ?`,
    [apiKey.key, RECENT_LIMIT]
  );
  const recent = rows.map((row) => {
    const { inputTokens, outputTokens } = rowTokens(row);
    const meta = parseJson(row.meta, {}) || {};
    const latency = meta.latencyMs ?? meta.latency?.total ?? null;
    return {
      timestamp: row.timestamp,
      model: row.model || "unknown",
      provider: providerDisplayName(row.provider, nodeNames),
      inputTokens,
      outputTokens,
      cost: Math.round((Number(row.cost) || 0) * 1e6) / 1e6,
      status: row.status || "ok",
      latencyMs: Number.isFinite(latency) ? Math.round(Number(latency)) : null,
    };
  });
  return {
    inFlight: countInFlightForKey(apiKey.id),
    recent,
    generatedAt: now.toISOString(),
  };
}
