import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { getMeta } from "../helpers/metaStore.js";

export const EVENT_RETENTION_DAYS = 180;
export const EVENTS_SINCE_KEY = "eventsRecordingSince";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PAGE_SIZE = 100;
let lastPrunedAt = 0;

export async function pruneEvents(nowMs = Date.now()) {
  const db = await getAdapter();
  const cutoff = new Date(nowMs - EVENT_RETENTION_DAYS * DAY_MS).toISOString();
  return db.run(`DELETE FROM events WHERE timestamp < ?`, [cutoff]).changes;
}

// True when the row is new. The check and the insert share one write
// transaction, so two processes cannot both get true.
export async function insertEvent({ timestamp, type, provider, connectionId, accountName, title, detail, dedupe }) {
  const db = await getAdapter();
  const keys = [dedupe.key, ...(dedupe.near || [])];
  let added = false;
  db.transaction(() => {
    const marks = keys.map(() => "?").join(", ");
    if (db.get(`SELECT id FROM events WHERE dedupeKey IN (${marks})`, keys)) return;
    added = db.run(
      `INSERT OR IGNORE INTO events(timestamp, type, provider, connectionId, accountName, title, detail, dedupeKey)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      [timestamp, type, provider, connectionId, accountName, title, stringifyJson(detail || {}), dedupe.key],
    ).changes > 0;
  });
  if (added && Date.now() - lastPrunedAt > DAY_MS) {
    lastPrunedAt = Date.now();
    await pruneEvents();
  }
  return added;
}

export async function listEvents({ types = [], provider = null, connectionId = null, page = 1, pageSize = 20 } = {}) {
  const db = await getAdapter();
  const where = [];
  const params = [];
  if (types.length) {
    where.push(`type IN (${types.map(() => "?").join(", ")})`);
    params.push(...types);
  }
  if (provider) {
    where.push("provider = ?");
    params.push(provider);
  }
  if (connectionId) {
    where.push("connectionId = ?");
    params.push(connectionId);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(pageSize) || 20));
  const total = db.get(`SELECT COUNT(*) AS c FROM events ${filter}`, params)?.c || 0;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(totalPages, Math.max(1, Math.trunc(page) || 1));
  const rows = db.all(
    `SELECT id, timestamp, type, provider, connectionId, accountName, title, detail
     FROM events ${filter} ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, size, (current - 1) * size],
  );
  return {
    items: rows.map((row) => ({ ...row, detail: parseJson(row.detail, {}) })),
    pagination: { page: current, pageSize: size, total, totalPages },
  };
}

export async function getEventAccounts() {
  const db = await getAdapter();
  return db.all(`SELECT connectionId, provider, accountName AS name FROM events WHERE type NOT LIKE 'free_model_%' GROUP BY connectionId ORDER BY accountName`);
}

export function getRecordingSince() {
  return getMeta(EVENTS_SINCE_KEY);
}
