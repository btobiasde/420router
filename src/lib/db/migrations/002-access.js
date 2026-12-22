export default {
  version: 2,
  name: "access",
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      tokenLimit INTEGER,
      providerLimits TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      passwordHash TEXT NOT NULL,
      role TEXT NOT NULL,
      planId TEXT,
      isActive INTEGER DEFAULT 1,
      tokenLimit INTEGER,
      providerLimits TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )`);
    const cols = db.all(`PRAGMA table_info(apiKeys)`).map((row) => row.name);
    if (!cols.includes("ownerUserId")) {
      db.exec(`ALTER TABLE apiKeys ADD COLUMN ownerUserId TEXT`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_ak_owner ON apiKeys(ownerUserId)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)`);
    // usageHistory may not exist yet on partial legacy DBs; schema sync creates it with this index later.
    const hasUsageHistory = db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'usageHistory'`);
    if (hasUsageHistory) {
      db.exec(`CREATE INDEX IF NOT EXISTS idx_uh_apikey ON usageHistory(apiKey)`);
    }
  },
};
