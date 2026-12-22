import { getMetaSync, setMetaSync } from "../helpers/metaStore.js";
import { parseJson } from "../helpers/jsonCol.js";

// Frozen copy of what the hard-coded probe sent when the tasks replaced it.
// revision 2 is the old PROBE_PROMPT_VERSION, so existing rows stay comparable.
const SEED = {
  prompt: "Write a detailed essay about the history of container shipping.",
  maxTokens: 300,
  intervalSec: 60,
  timeoutSec: 45,
  revision: 2,
};
const SEEDED_FLAG = "probeTasksSeeded";

const CREATE_TASKS = `CREATE TABLE IF NOT EXISTS probeTasks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  provider TEXT NOT NULL,
  connectionId TEXT,
  model TEXT,
  prompt TEXT NOT NULL,
  maxTokens INTEGER NOT NULL,
  intervalSec INTEGER NOT NULL,
  timeoutSec INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  lastRunAt TEXT,
  leaseUntil TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
)`;

function tableExists(db, name) {
  return !!db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
}

function isOpenScale(row) {
  const data = parseJson(row.data, {}) || {};
  if (row.provider === "openscale" || row.name === "openscale") return true;
  const base = String(data.providerSpecificData?.baseUrl || data.baseUrl || "").toLowerCase();
  return base.includes("openscale.so") || base.includes("openscale.systems");
}

function seed(db) {
  const byProvider = new Map();
  for (const row of db.all(`SELECT id, provider, name, data FROM providerConnections`)) {
    if (!isOpenScale(row)) continue;
    if (!byProvider.has(row.provider)) byProvider.set(row.provider, []);
    byProvider.get(row.provider).push(row.id);
  }
  const now = new Date().toISOString();
  for (const [provider, connectionIds] of byProvider) {
    const id = `openscale-${provider}`;
    const node = db.get(`SELECT name FROM providerNodes WHERE id = ?`, [provider]);
    db.run(
      `INSERT OR IGNORE INTO probeTasks(id, name, enabled, provider, connectionId, model, prompt, maxTokens, intervalSec, timeoutSec, revision, lastRunAt, createdAt, updatedAt)
       VALUES(?, ?, 1, ?, NULL, NULL, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [id, node?.name || "OpenScale", provider, SEED.prompt, SEED.maxTokens, SEED.intervalSec, SEED.timeoutSec, SEED.revision, now, now],
    );
    const marks = connectionIds.map(() => "?").join(", ");
    db.run(`UPDATE probes SET taskId = ? WHERE taskId IS NULL AND connectionId IN (${marks})`, [id, ...connectionIds]);
  }
}

const migration = {
  version: 11,
  name: "probe-tasks",
  up(db) {
    if (!tableExists(db, "probes") || !tableExists(db, "providerConnections")) return;
    db.exec(CREATE_TASKS);
    if (!db.all(`PRAGMA table_info(probes)`).some((c) => c.name === "taskId")) {
      db.exec(`ALTER TABLE probes ADD COLUMN taskId TEXT`);
    }
    if (getMetaSync(db, SEEDED_FLAG, "0") !== "1") {
      if (tableExists(db, "providerNodes")) seed(db);
      setMetaSync(db, SEEDED_FLAG, "1");
    }
    // After the backfill, so the index is built once instead of updated per row.
    db.exec("CREATE INDEX IF NOT EXISTS idx_probes_task_ts ON probes(taskId, timestamp DESC)");
  },
};

export default migration;
