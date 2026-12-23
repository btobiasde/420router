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
const HOUR_MS = 60 * 60 * 1000;
const SERIES_MODELS = 4;
const DEFAULT_PERIOD = "24h";
const USAGE_PERIODS = {
  "24h": { bucket: "hour", points: 24, stepMs: HOUR_MS },
  "7d": { bucket: "day", points: 7, stepMs: DAY_MS },
  "30d": { bucket: "day", points: 30, stepMs: DAY_MS },
};
// Length of the UTC text prefix ("2026-12-23T14") that identifies one point.
const BUCKET_KEY_LENGTH = { hour: 13, day: 10 };

const roundCost = (value) => Math.round((Number(value) || 0) * 1e6) / 1e6;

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
  const value = String(period || "").toLowerCase();
  return Object.hasOwn(USAGE_PERIODS, value) ? value : DEFAULT_PERIOD;
}

const emptyPoint = () => ({ requests: 0, tokens: 0, cost: 0 });

function addPoint(point, row) {
  point.requests += row.requests;
  point.tokens += row.inputTokens + row.outputTokens;
  point.cost += row.cost;
}

const roundPoint = (point) => ({ ...point, cost: roundCost(point.cost) });

function topModelNames(rows) {
  const byName = new Map();
  for (const row of rows) {
    const entry = byName.get(row.model) || emptyPoint();
    addPoint(entry, row);
    byName.set(row.model, entry);
  }
  return [...byName]
    .sort(([nameA, a], [nameB, b]) => b.cost - a.cost || b.requests - a.requests || nameA.localeCompare(nameB))
    .slice(0, SERIES_MODELS)
    .map(([name]) => name);
}

function buildSeries(rows, seriesModels, { startMs, points, stepMs, keyLength }) {
  const byKey = new Map();
  for (let i = 0; i < points; i += 1) {
    const t = new Date(startMs + i * stepMs).toISOString();
    byKey.set(t.slice(0, keyLength), { t, ...emptyPoint(), models: {}, other: emptyPoint() });
  }
  for (const row of rows) {
    const point = byKey.get(row.bucketKey);
    if (!point) continue;
    addPoint(point, row);
    addPoint(seriesModels.includes(row.model) ? (point.models[row.model] ??= emptyPoint()) : point.other, row);
  }
  return [...byKey.values()].map((point) => ({
    ...roundPoint(point),
    models: Object.fromEntries(Object.entries(point.models).map(([name, value]) => [name, roundPoint(value)])),
    other: roundPoint(point.other),
  }));
}

export async function getShareUsage(apiKey, period = DEFAULT_PERIOD, { now = new Date() } = {}) {
  const normalized = normalizeUsagePeriod(period);
  const { bucket, points, stepMs } = USAGE_PERIODS[normalized];
  const keyLength = BUCKET_KEY_LENGTH[bucket];
  const startMs = Math.floor(now.getTime() / stepMs) * stepMs - (points - 1) * stepMs;
  const db = await getAdapter();
  const usage = usageSource(db, new Date(startMs).toISOString());
  const rows = db.all(
    `SELECT substr(bucket, 1, ${keyLength}) AS bucketKey, provider, model, SUM(requests) AS requests,
            SUM(promptTokens) AS inputTokens, SUM(completionTokens) AS outputTokens,
            SUM(cachedTokens) AS cachedTokens, SUM(cacheWriteTokens) AS cacheWriteTokens,
            SUM(uncachedTokens) AS uncachedTokens, SUM(cost) AS cost
       FROM ${usage.sql}
      WHERE apiKey = ?
      GROUP BY 1, 2, 3`,
    [...usage.params, apiKey.key]
  ).map((row) => ({ ...row, model: row.model || "unknown", cost: Number(row.cost) || 0 }));
  const nodeNames = await loadNodeNames();

  const totals = { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, uncachedTokens: 0, cost: 0 };
  const byModel = new Map();
  for (const row of rows) {
    for (const field of Object.keys(totals)) totals[field] += row[field];
    const modelKey = `${row.model}|${row.provider}`;
    let entry = byModel.get(modelKey);
    if (!entry) {
      entry = {
        model: row.model,
        provider: providerDisplayName(row.provider === "unknown" ? null : row.provider, nodeNames),
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        cost: 0,
      };
      byModel.set(modelKey, entry);
    }
    for (const field of ["requests", "inputTokens", "outputTokens", "cachedTokens", "cost"]) entry[field] += row[field];
  }

  const seriesModels = topModelNames(rows);
  return {
    period: normalized,
    bucket,
    totals: { ...totals, tokens: totals.inputTokens + totals.outputTokens, cost: roundCost(totals.cost) },
    models: [...byModel.values()]
      .sort((a, b) => b.cost - a.cost || b.requests - a.requests || a.model.localeCompare(b.model))
      .map((entry) => ({ ...entry, cost: roundCost(entry.cost) })),
    seriesModels,
    series: buildSeries(rows, seriesModels, { startMs, points, stepMs, keyLength }),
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
