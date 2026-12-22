import { getAdapter } from "@/lib/db/driver.js";
import { reassignRollupApiKey } from "@/lib/db/repos/usageRollup.js";

const LAST_USED_MIN_INTERVAL_MS = 60 * 1000;

function rowToLink(row) {
  if (!row) return null;
  return {
    id: row.id,
    apiKeyId: row.apiKeyId,
    secretHash: row.secretHash,
    createdAt: row.createdAt,
    createdBy: row.createdBy || null,
    expiresAt: row.expiresAt || null,
    revokedAt: row.revokedAt || null,
    lastUsedAt: row.lastUsedAt || null,
  };
}

export async function getShareLinkById(id) {
  if (!id) return null;
  const db = await getAdapter();
  return rowToLink(db.get(`SELECT * FROM share_links WHERE id = ?`, [id]));
}

export async function getActiveShareLinkForApiKey(apiKeyId, nowIso = new Date().toISOString()) {
  if (!apiKeyId) return null;
  const db = await getAdapter();
  const row = db.get(
    `SELECT * FROM share_links
      WHERE apiKeyId = ? AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt > ?)
      ORDER BY createdAt DESC LIMIT 1`,
    [apiKeyId, nowIso]
  );
  return rowToLink(row);
}

export async function listShareLinksForApiKey(apiKeyId) {
  if (!apiKeyId) return [];
  const db = await getAdapter();
  return db
    .all(`SELECT * FROM share_links WHERE apiKeyId = ? ORDER BY createdAt DESC`, [apiKeyId])
    .map(rowToLink);
}

export async function insertShareLink(link) {
  const db = await getAdapter();
  db.run(
    `INSERT INTO share_links(id, apiKeyId, secretHash, createdAt, createdBy, expiresAt, revokedAt, lastUsedAt)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      link.id,
      link.apiKeyId,
      link.secretHash,
      link.createdAt,
      link.createdBy || null,
      link.expiresAt || null,
      link.revokedAt || null,
      link.lastUsedAt || null,
    ]
  );
  return link;
}

export async function revokeShareLink(id, revokedAt = new Date().toISOString()) {
  if (!id) return false;
  const db = await getAdapter();
  const res = db.run(`UPDATE share_links SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL`, [revokedAt, id]);
  return (res?.changes ?? 0) > 0;
}

export async function revokeActiveShareLinksForApiKey(apiKeyId, revokedAt = new Date().toISOString()) {
  if (!apiKeyId) return 0;
  const db = await getAdapter();
  const res = db.run(`UPDATE share_links SET revokedAt = ? WHERE apiKeyId = ? AND revokedAt IS NULL`, [revokedAt, apiKeyId]);
  return res?.changes ?? 0;
}

// Secret rotation and usage re-attribution in one transaction. Account spend
// limits sum usageHistory over the CURRENT key secrets (listKeySecretsForUser),
// so rows recorded under the old secret must move with it or a share link
// holder could reset a spend limit by regenerating the key.
// usageDaily.byApiKey / byClient JSON blobs and the in-memory recent ring still
// carry the old secret; they feed dashboard aggregates only, never limits or the
// share-link API, so they are intentionally left alone.
export async function replaceApiKeySecret(apiKeyId, oldSecret, newSecret) {
  const db = await getAdapter();
  let replaced = false;
  db.transaction(() => {
    const res = db.run(`UPDATE apiKeys SET key = ? WHERE id = ? AND key = ?`, [newSecret, apiKeyId, oldSecret]);
    if ((res?.changes ?? 0) === 0) return;
    db.run(`UPDATE usageHistory SET apiKey = ? WHERE apiKey = ?`, [newSecret, oldSecret]);
    reassignRollupApiKey(db, oldSecret, newSecret);
    replaced = true;
  });
  return replaced;
}

export async function touchShareLinkLastUsed(id, nowMs = Date.now(), minIntervalMs = LAST_USED_MIN_INTERVAL_MS) {
  if (!id) return false;
  const db = await getAdapter();
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - minIntervalMs).toISOString();
  const res = db.run(
    `UPDATE share_links SET lastUsedAt = ? WHERE id = ? AND (lastUsedAt IS NULL OR lastUsedAt <= ?)`,
    [nowIso, id, cutoffIso]
  );
  return (res?.changes ?? 0) > 0;
}
