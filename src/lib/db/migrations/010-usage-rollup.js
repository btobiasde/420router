function tableExists(db, name) {
  const row = db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return !!row;
}

// Rollup of usageHistory with every dimension the dashboard groups by, see
// repos/usageRollup.js. Filled in the background after boot. It supersedes
// usageInsightsRollup (migration 8), which stays in place so an older image
// can still run on this database. Windows are replaced as a whole, so there is
// no unique key and only the bucket is indexed.
const CREATE_ROLLUP = `CREATE TABLE IF NOT EXISTS usageRollup (
  bucket TEXT NOT NULL,
  provider TEXT NOT NULL,
  connectionId TEXT NOT NULL,
  apiKey TEXT NOT NULL,
  clientTool TEXT NOT NULL,
  clientIp TEXT NOT NULL,
  model TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  requestedModel TEXT NOT NULL,
  routedModel TEXT NOT NULL,
  rule TEXT NOT NULL,
  savers TEXT NOT NULL,
  requests INTEGER NOT NULL,
  promptTokens INTEGER NOT NULL,
  completionTokens INTEGER NOT NULL,
  cachedTokens INTEGER NOT NULL,
  cacheWriteTokens INTEGER NOT NULL,
  uncachedTokens INTEGER NOT NULL,
  rtkTokens INTEGER NOT NULL,
  headroomTokens INTEGER NOT NULL,
  cost REAL NOT NULL,
  errors INTEGER NOT NULL,
  lastAt TEXT NOT NULL
)`;

export default {
  version: 10,
  name: "usage-rollup",
  up(db) {
    if (!tableExists(db, "usageHistory")) return;
    db.exec(CREATE_ROLLUP);
    db.exec("CREATE INDEX IF NOT EXISTS idx_ur_bucket ON usageRollup(bucket)");
  },
};
