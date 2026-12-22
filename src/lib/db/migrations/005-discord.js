function columnNames(db, table) {
  return db.all(`PRAGMA table_info(${table})`).map((row) => row.name);
}

function addColumn(db, table, name, definition) {
  if (!columnNames(db, table).includes(name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

export default {
  version: 5,
  name: "discord",
  up(db) {
    addColumn(db, "users", "discordId", "TEXT");
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discordId ON users(discordId)`);
  },
};
