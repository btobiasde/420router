// Failed upstream attempts. usageHistory only knows answered requests, so every
// error rate built on it was 0. One row here is one attempt: a combo or account
// fallback may still have answered the request the client sent.

import { createHash } from "node:crypto";
import { messageFromJson, statusText } from "@/shared/utils/errorText.js";
import { getAdapter } from "../driver.js";

export const RECORDING_SINCE_KEY = "requestErrorsSince";
// Provider column of requests the router itself rejected because of a key limit.
export const ROUTER_LIMIT_SOURCE = "Key limit";

const FLUSH_INTERVAL_MS = 2000;
const MAX_BUFFER = 500;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
// Bounds the synchronous summary scan to well under 200 ms.
const MAX_ROWS = 20000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const MAX_MESSAGE_CHARS = 300;

export { statusText as statusLabel };

export function hashApiKey(raw) {
  const key = typeof raw === "string" ? raw.trim() : "";
  return key ? createHash("sha1").update(key).digest("hex").slice(0, 12) : null;
}

// Upstream messages can echo credentials or addresses. They are shown in the
// dashboard, so strip those before anything is stored.
export function sanitizeErrorMessage(message) {
  const text = typeof message === "string" ? message : message == null ? "" : JSON.stringify(message) || "";
  const raw = text.slice(0, MAX_MESSAGE_CHARS * 10);
  return (raw.trimStart().startsWith("{") ? messageFromJson(raw) || raw : raw)
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, "$1 [redacted]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[redacted]")
    .replace(/\b(?:sk|pk|rk|gsk|xai|key|ghp|gho|ghu|ghs|ya29|AIza)[-_.]?[\w.-]{16,}/g, "[redacted]")
    .replace(/([?&](?:key|token|api_key|access_token|sig|signature)=)[^&\s"']+/gi, "$1[redacted]")
    .replace(/[\w.%+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
}

const state = (globalThis.__requestErrors ??= { buffer: [], timer: null, prunedAt: 0, dropped: 0 });

/** Queue one failed attempt. Never throws and never blocks the request path. */
export function recordRequestError(entry) {
  try {
    if (state.buffer.length >= MAX_BUFFER) { state.dropped += 1; return; }
    const status = Number(entry?.status);
    state.buffer.push([
      new Date().toISOString(), entry?.provider || "unknown", entry?.model || "unknown", entry?.requestedModel || null,
      entry?.connectionId || "", hashApiKey(entry?.apiKey), entry?.clientTool || null,
      Number.isInteger(status) && status > 0 ? status : 502,
      sanitizeErrorMessage(entry?.message) || null,
      Number.isFinite(entry?.durationMs) ? Math.round(entry.durationMs) : null,
    ]);
    if (!state.timer) {
      state.timer = setTimeout(() => { flushRequestErrors().catch(() => {}); }, FLUSH_INTERVAL_MS);
      state.timer.unref?.();
    }
  } catch { /* an unrecorded failure must not fail the request */ }
}

export async function flushRequestErrors(nowMs = Date.now()) {
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  const rows = state.buffer.splice(0);
  if (state.dropped) {
    console.warn(`[requestErrors] ${state.dropped} failures not recorded (buffer full)`);
    state.dropped = 0;
  }
  if (!rows.length) return;
  try {
    const db = await getAdapter();
    db.transaction(() => {
      for (const row of rows) {
        db.run(
          `INSERT INTO requestErrors(timestamp, provider, model, requestedModel, connectionId, keyHash, clientTool, status, message, durationMs)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          row
        );
      }
      if (nowMs - state.prunedAt > PRUNE_INTERVAL_MS) {
        state.prunedAt = nowMs;
        db.run(`DELETE FROM requestErrors WHERE timestamp < ?`, [new Date(nowMs - RETENTION_MS).toISOString()]);
        db.run(`DELETE FROM requestErrors WHERE id <= (SELECT MAX(id) FROM requestErrors) - ?`, [MAX_ROWS]);
      }
    });
  } catch (error) {
    console.error("[requestErrors] write failed:", error?.message || error);
  }
}

/** Moment since which failures are recorded; set once, on the first start with this feature. */
export function recordingSince(db, nowMs = Date.now()) {
  const read = () => db.get(`SELECT value FROM _meta WHERE key = ?`, [RECORDING_SINCE_KEY])?.value || null;
  const existing = read();
  if (existing) return existing;
  db.run(`INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO NOTHING`, [RECORDING_SINCE_KEY, new Date(nowMs).toISOString()]);
  return read();
}

function errorWhere({ sinceIso, untilIso, provider, connectionId, model, status }) {
  const where = ["timestamp >= ?"];
  const params = [sinceIso];
  if (untilIso) { where.push("timestamp < ?"); params.push(untilIso); }
  if (provider) { where.push("provider = ?"); params.push(provider); }
  if (connectionId) { where.push("connectionId = ?"); params.push(connectionId); }
  if (model) { where.push("model = ?"); params.push(model); }
  if (status) { where.push("status = ?"); params.push(status); }
  return { sql: `WHERE ${where.join(" AND ")}`, params };
}

/**
 * Failure counts of a window, read in one pass over the covering index.
 * `chars` cuts the ISO timestamp: 13 = hour, 10 = day (UTC).
 */
export function summarizeErrors(db, chars, filter) {
  const where = errorWhere(filter);
  const rows = db.all(
    `SELECT substr(timestamp, 1, ?) AS slot, status, provider, model, connectionId, COUNT(*) AS count, MAX(timestamp) AS lastAt
       FROM requestErrors ${where.sql} GROUP BY slot, status, provider, model, connectionId`,
    [chars, ...where.params]
  );
  const by = (column) => {
    const groups = new Map();
    for (const r of rows) {
      const g = groups.get(r[column]) || { id: r[column], count: 0, lastAt: "", lastStatus: null };
      g.count += r.count;
      if (r.lastAt > g.lastAt) { g.lastAt = r.lastAt; g.lastStatus = r.status; }
      groups.set(r[column], g);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  };
  return { total: rows.reduce((sum, r) => sum + r.count, 0), by };
}

export function listErrors(db, filter, { limit, offset }) {
  const where = errorWhere(filter);
  return db.all(`SELECT * FROM requestErrors ${where.sql} ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?`, [...where.params, limit, offset]);
}

// Models the provider last rejected as gone: newest 404/410 attempt per provider
// and model, with no successful request after it.
export async function getGoneModels(sinceMs) {
  const db = await getAdapter();
  const rows = db.all(
    `SELECT provider, model, status, message, timestamp AS at FROM requestErrors WHERE timestamp >= ? AND status IN (404, 410) ORDER BY timestamp DESC`,
    [new Date(sinceMs).toISOString()]
  );
  const gone = new Map();
  for (const row of rows) {
    const model = String(row.model || "").trim();
    if (!model || model === "-") continue;
    const key = `${row.provider}|${model}`;
    if (gone.has(key)) continue;
    if (Number(row.status) === 404 && !/model|deprecat|not found|no longer|does not exist|retired/i.test(String(row.message || ""))) continue;
    gone.set(key, { provider: row.provider, model, status: row.status, message: row.message, at: row.at });
  }
  const out = [];
  for (const row of gone.values()) {
    const ok = db.get(`SELECT 1 AS ok FROM usageHistory WHERE timestamp > ? AND provider = ? AND model = ? LIMIT 1`, [row.at, row.provider, row.model]);
    if (!ok) out.push(row);
  }
  return out;
}
