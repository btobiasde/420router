function tableExists(db, name) {
  const row = db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return !!row;
}

export default {
  version: 7,
  name: "usage-history-aggregation-indexes",
  up(db) {
    // An old database can run the migration chain before the additive schema sync
    // has created usageHistory (schema-1 test fixtures do), so guard on existence.
    if (!tableExists(db, "usageHistory")) return;
    db.exec(`CREATE INDEX IF NOT EXISTS idx_uh_ts_provider_cost ON usageHistory(timestamp, provider, cost)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_uh_ts_model_provider_cost ON usageHistory(timestamp, model, provider, cost)`);
  },
};
