function tableExists(db, name) {
  const row = db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return !!row;
}

// One row per OpenScale speed probe (one fixed prompt to one account). The
// dashboard aggregates these over the day and week.
const CREATE_PROBES = `CREATE TABLE IF NOT EXISTS probes (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  connectionId TEXT NOT NULL,
  accountName TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  ttftMs INTEGER,
  genMs INTEGER,
  totalMs INTEGER,
  outputTokens INTEGER,
  reasoningTokens INTEGER,
  tps REAL,
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT
)`;
const CREATE_PROBES_TS = "CREATE INDEX IF NOT EXISTS idx_probes_ts ON probes(timestamp DESC)";
const CREATE_PROBES_CONN_TS = "CREATE INDEX IF NOT EXISTS idx_probes_conn_ts ON probes(connectionId, timestamp DESC)";

export default {
  version: 9,
  name: "probes",
  up(db) {
    if (tableExists(db, "probes")) return;
    db.exec(CREATE_PROBES);
    db.exec(CREATE_PROBES_TS);
    db.exec(CREATE_PROBES_CONN_TS);
  },
};
