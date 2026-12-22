import { getMetaSync, setMetaSync } from "../helpers/metaStore.js";

const SINCE_KEY = "eventsRecordingSince";

const migration = {
  version: 12,
  name: "events",
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      type TEXT NOT NULL,
      provider TEXT NOT NULL,
      connectionId TEXT NOT NULL,
      accountName TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      detail TEXT,
      dedupeKey TEXT NOT NULL UNIQUE
    )`);
    db.exec("CREATE INDEX IF NOT EXISTS idx_events_ts ON events(timestamp DESC)");
    if (!getMetaSync(db, SINCE_KEY)) setMetaSync(db, SINCE_KEY, new Date().toISOString());
  },
};

export default migration;
