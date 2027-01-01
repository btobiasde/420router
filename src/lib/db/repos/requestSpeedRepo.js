// Speed of every streamed answer. Kept apart from usageHistory because its time
// series need many narrow rows, not the JSON of the usage rows.
import { getAdapter } from "../driver.js";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const PRUNE_BATCH = 5000;

let prunedAt = 0;

export async function recordRequestSpeed({ provider, connectionId, model, ttftMs, genMs, outputTokens, contextTokens }, now = Date.now()) {
  if (!provider || !model || !(ttftMs >= 0) || !(genMs >= 0) || !(outputTokens > 0)) return;
  const db = await getAdapter();
  db.run(
    `INSERT INTO requestSpeed(timestamp, provider, connectionId, model, ttftMs, genMs, outputTokens, contextTokens) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
    [new Date(now).toISOString(), provider, connectionId || "", model, Math.round(ttftMs), Math.round(genMs), Math.round(outputTokens), Math.round(contextTokens) || 0]
  );
  if (now - prunedAt < PRUNE_EVERY_MS) return;
  prunedAt = now;
  db.run(`DELETE FROM requestSpeed WHERE id IN (SELECT id FROM requestSpeed WHERE timestamp < ? LIMIT ${PRUNE_BATCH})`, [new Date(now - RETENTION_MS).toISOString()]);
}

/** Rows since a time, one provider or all of them. */
export async function readRequestSpeed(sinceMs, untilMs, provider = null) {
  const db = await getAdapter();
  return db.all(
    `SELECT timestamp, provider, connectionId, model, ttftMs, genMs, outputTokens, contextTokens FROM requestSpeed
      WHERE timestamp >= ? AND timestamp < ?${provider ? " AND provider = ?" : ""}`,
    [new Date(sinceMs).toISOString(), new Date(untilMs).toISOString(), ...(provider ? [provider] : [])]
  );
}
