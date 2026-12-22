import { getAdapter } from "../db/driver.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export async function writeAudit({ actor, target, action, detail = null }) {
  const db = await getAdapter();
  const at = new Date().toISOString();
  db.run(
    `INSERT INTO access_audit(at, actorUserId, actorUsername, targetUserId, targetUsername, action, detail)
     VALUES(?, ?, ?, ?, ?, ?, ?)`,
    [
      at,
      actor?.userId || null,
      actor?.username || null,
      target?.id || null,
      target?.username || null,
      String(action),
      detail == null ? null : String(detail),
    ]
  );
  return { at, action };
}

export async function listAudit(limit = DEFAULT_LIMIT) {
  const parsed = parseInt(limit, 10);
  const count = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), MAX_LIMIT) : DEFAULT_LIMIT;
  const db = await getAdapter();
  return db
    .all(`SELECT * FROM access_audit ORDER BY id DESC LIMIT ?`, [count])
    .map((row) => ({
      id: row.id,
      at: row.at,
      actorUserId: row.actorUserId || null,
      actorUsername: row.actorUsername || null,
      targetUserId: row.targetUserId || null,
      targetUsername: row.targetUsername || null,
      action: row.action,
      detail: row.detail || null,
    }));
}
