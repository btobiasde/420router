function tableExists(db, name) {
  const row = db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return !!row;
}

// Rollup of usageHistory at 10-minute resolution per provider, account
// (connection), API key, client tool, client IP and model. Provider insights
// reads this table instead of scanning the raw history (hundreds of thousands of
// rows for 7d): every 7d/30d query becomes a few ms. The bucket key is the
// UTC ISO timestamp rounded down to ten minutes, e.g. "2026-12-20T17:30".
const CREATE_ROLLUP = `CREATE TABLE IF NOT EXISTS usageInsightsRollup (
  bucket TEXT NOT NULL,
  provider TEXT NOT NULL,
  connectionId TEXT NOT NULL DEFAULT '',
  apiKey TEXT NOT NULL DEFAULT '',
  clientTool TEXT NOT NULL DEFAULT '',
  clientIp TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  requests INTEGER NOT NULL DEFAULT 0,
  promptTokens INTEGER NOT NULL DEFAULT 0,
  completionTokens INTEGER NOT NULL DEFAULT 0,
  cachedTokens INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, provider, connectionId, apiKey, clientTool, clientIp, model)
) WITHOUT ROWID`;

const CREATE_BUCKET_INDEX = "CREATE INDEX IF NOT EXISTS idx_uir_bucket ON usageInsightsRollup(bucket)";
const CREATE_CONN_BUCKET_INDEX = "CREATE INDEX IF NOT EXISTS idx_uir_conn_bucket ON usageInsightsRollup(connectionId, bucket)";
const CREATE_PROVIDER_BUCKET_INDEX = "CREATE INDEX IF NOT EXISTS idx_uir_provider_bucket ON usageInsightsRollup(provider, bucket)";

export default {
  version: 8,
  name: "usage-history-provider-insights-rollup",
  up(db) {
    if (!tableExists(db, "usageHistory")) return;
    db.exec(CREATE_ROLLUP);
    db.exec(CREATE_BUCKET_INDEX);
    db.exec(CREATE_CONN_BUCKET_INDEX);
    db.exec(CREATE_PROVIDER_BUCKET_INDEX);
  },
};
