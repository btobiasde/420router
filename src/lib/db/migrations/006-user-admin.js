function columnNames(db, table) {
  return db.all(`PRAGMA table_info(${table})`).map((row) => row.name);
}

function addColumn(db, table, name, definition) {
  if (!columnNames(db, table).includes(name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

export default {
  version: 6,
  name: "user-admin",
  up(db) {
    addColumn(db, "users", "lastLoginAt", "TEXT");
    addColumn(db, "users", "sessionVersion", "INTEGER DEFAULT 0");
    db.exec(
      `CREATE TABLE IF NOT EXISTS access_audit (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         at TEXT NOT NULL,
         actorUserId TEXT,
         actorUsername TEXT,
         targetUserId TEXT,
         targetUsername TEXT,
         action TEXT NOT NULL,
         detail TEXT
       )`
    );
    db.exec(`CREATE INDEX IF NOT EXISTS idx_access_audit_id ON access_audit(id DESC)`);
  },
};
