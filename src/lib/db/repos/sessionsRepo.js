// Persistence for live sessions and session instructions. Synchronous on
// purpose: liveSessions.js calls it from a timer and from the request path,
// and better-sqlite3 / node:sqlite calls are synchronous.

import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

const SESSION_FIELDS = [
  "id", "apiKeyId", "apiKeyName", "clientTool", "clientSessionId", "startedAt", "lastSeenAt",
  "requests", "model", "provider", "connectionId", "connections", "effort", "effortLog", "messages", "contextTokens",
  "promptTokens", "cacheReadTokens", "cacheWriteTokens", "outputTokens", "fastTokens", "rewrites", "rewriteCauses", "rewriteLog", "keepAlive", "errors",
  "lastLatencyMs", "lastTtftMs", "timings",
];

function pick(obj, fields) {
  const out = {};
  for (const f of fields) out[f] = obj[f] ?? null;
  return out;
}

export function createSessionStore(db) {
  return {
    upsertSessions(rows) {
      if (!rows.length) return;
      db.transaction(() => {
        for (const s of rows) {
          db.run(
            `INSERT INTO sessions(id, lastSeenAt, data) VALUES(?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET lastSeenAt = excluded.lastSeenAt, data = excluded.data`,
            [s.id, s.lastSeenAt, stringifyJson(pick(s, SESSION_FIELDS))],
          );
        }
      });
    },
    pruneSessions(beforeMs) {
      db.run(`DELETE FROM sessions WHERE lastSeenAt < ?`, [beforeMs]);
    },
    loadSessions(sinceMs) {
      return db.all(`SELECT data FROM sessions WHERE lastSeenAt >= ? ORDER BY lastSeenAt DESC`, [sinceMs])
        .map((r) => parseJson(r.data, null))
        .filter((s) => s && s.id);
    },
    saveInstruction(ins) {
      db.run(
        `INSERT INTO sessionInstructions(id, createdAt, data) VALUES(?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
        [ins.id, ins.createdAt, stringifyJson(ins)],
      );
    },
    getInstruction(id) {
      const row = db.get(`SELECT data FROM sessionInstructions WHERE id = ?`, [id]);
      return row ? parseJson(row.data, null) : null;
    },
    loadInstructions(sinceMs) {
      db.run(`DELETE FROM sessionInstructions WHERE createdAt < ?`, [sinceMs]);
      return db.all(`SELECT data FROM sessionInstructions ORDER BY createdAt ASC`)
        .map((r) => parseJson(r.data, null))
        .filter((i) => i && i.id);
    },
  };
}

let installed = null;

// Wires the store into the live-session tracker once per process.
export async function ensureSessionStore() {
  if (installed) return installed;
  installed = (async () => {
    const db = await getAdapter();
    const { configureSessionStore } = await import("open-sse/services/liveSessions.js");
    configureSessionStore(createSessionStore(db));
    return true;
  })().catch((error) => {
    installed = null;
    console.warn(`[SESSIONS] store unavailable: ${error.message}`);
    return false;
  });
  return installed;
}
