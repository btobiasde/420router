export default {
  version: 4,
  name: "share-links",
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS share_links (
      id TEXT PRIMARY KEY,
      apiKeyId TEXT NOT NULL,
      secretHash TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      createdBy TEXT,
      expiresAt TEXT,
      revokedAt TEXT,
      lastUsedAt TEXT
    )`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_share_links_apiKeyId ON share_links(apiKeyId)`);
  },
};
