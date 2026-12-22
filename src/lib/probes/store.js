// Storage for probe runs. Synchronous on purpose: the runner calls it from a
// timer and from the request path, node:sqlite / better-sqlite3 are sync.

import { getAdapter } from "@/lib/db/driver.js";

const DELETE_BATCH = 5000;

export function createProbeStore(db) {
  return {
    insert(row) {
      db.run(
        `INSERT INTO probes(id, timestamp, connectionId, accountName, model, promptVersion, ok, ttftMs, genMs, totalMs, outputTokens, reasoningTokens, tps, status, error, taskId)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id, row.timestamp, row.connectionId, row.accountName || "", row.model,
          row.promptVersion ?? 1, row.ok ? 1 : 0, row.ttftMs ?? null, row.genMs ?? null, row.totalMs ?? null,
          row.outputTokens ?? null, row.reasoningTokens ?? null, row.tps ?? null,
          row.status || "ok", row.error ? String(row.error).slice(0, 500) : null, row.taskId ?? null,
        ],
      );
    },
    // Every row of the window in timestamp order, oldest first. No LIMIT:
    // the window has to stay complete and the newest rows must never be cut.
    recent({ sinceIso, untilIso = null, connectionId = null, promptVersion = null }) {
      const where = ["timestamp >= ?"];
      const params = [sinceIso];
      if (untilIso) { where.push("timestamp < ?"); params.push(untilIso); }
      if (promptVersion !== null && promptVersion !== undefined) { where.push("promptVersion = ?"); params.push(promptVersion); }
      if (connectionId) { where.push("connectionId = ?"); params.push(connectionId); }
      const rows = db.all(
        `SELECT id, timestamp, connectionId, accountName, model, ok, ttftMs, genMs, totalMs, outputTokens, tps, status, error, taskId, promptVersion
         FROM probes WHERE ${where.join(" AND ")} ORDER BY timestamp ASC`,
        params,
      );
      return rows.map((r) => ({ ...r, ok: !!r.ok }));
    },
    // One batch per call, so a large history does not stall running streams.
    removeTaskRows(taskId) {
      return db.run(`DELETE FROM probes WHERE id IN (SELECT id FROM probes WHERE taskId = ? LIMIT ${DELETE_BATCH})`, [taskId]).changes;
    },
    prune(beforeIso) {
      db.run(`DELETE FROM probes WHERE timestamp < ?`, [beforeIso]);
    },
  };
}

const state = (globalThis.__probeStore ??= { store: null, installed: null });

export async function ensureProbeStore() {
  if (state.store) return state.store;
  if (!state.installed) {
    state.installed = (async () => {
      const db = await getAdapter();
      state.store = createProbeStore(db);
      return state.store;
    })().catch((error) => {
      state.installed = null;
      throw error;
    });
  }
  return state.installed;
}
