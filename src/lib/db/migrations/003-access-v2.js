import crypto from "node:crypto";

function columnNames(db, table) {
  return db.all(`PRAGMA table_info(${table})`).map((row) => row.name);
}

function addColumn(db, table, name, definition) {
  if (!columnNames(db, table).includes(name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

function emptyLimitLists() {
  return { providers: [], models: [] };
}

function templateLimits(rules = [], blocked = null, allowOnly = null) {
  return JSON.stringify({
    rules,
    blocked: blocked || emptyLimitLists(),
    allowOnly: allowOnly || emptyLimitLists(),
  });
}

export default {
  version: 3,
  name: "access-v2",
  up(db) {
    addColumn(db, "users", "displayName", "TEXT");
    addColumn(db, "users", "note", "TEXT");
    addColumn(db, "users", "loginEnabled", "INTEGER DEFAULT 0");
    addColumn(db, "users", "limits", "TEXT");
    addColumn(db, "plans", "limits", "TEXT");

    // Legacy token caps are no longer enforced. Drop them from existing users
    // (the only supported admin already has NULL there).
    db.exec(`UPDATE users SET tokenLimit = NULL, providerLimits = NULL`);

    const referencedByUser = db.get(
      `SELECT id FROM users WHERE role != 'admin' AND planId IS NOT NULL LIMIT 1`
    );

    if (!referencedByUser) {
      // No non-admin account points at a legacy plan: replace the token-based
      // presets with fresh USD spend-limit templates.
      db.exec(`DELETE FROM plans`);
      db.exec(`UPDATE users SET planId = NULL WHERE planId IS NOT NULL`);
      const now = new Date().toISOString();
      const templates = [
        {
          name: "Starter",
          limits: templateLimits([{ scope: "all", target: "", amount: 10, period: "month" }]),
        },
        {
          name: "Daily cap",
          limits: templateLimits([
            { scope: "all", target: "", amount: 3, period: "day" },
            { scope: "all", target: "", amount: 40, period: "month" },
          ]),
        },
        {
          name: "Claude only",
          limits: templateLimits(
            [{ scope: "provider", target: "claude", amount: 30, period: "month" }],
            null,
            { providers: ["claude"], models: [] }
          ),
        },
        {
          name: "Unlimited",
          limits: templateLimits([]),
        },
      ];
      for (const template of templates) {
        db.run(
          `INSERT INTO plans(id, name, tokenLimit, providerLimits, limits, createdAt, updatedAt) VALUES(?, ?, NULL, ?, ?, ?, ?)`,
          [crypto.randomUUID(), template.name, "{}", template.limits, now, now]
        );
      }
    } else {
      // Keep referenced legacy plans as templates. Only their blocked pools
      // (providerLimits value 0) carry over; token caps are dropped.
      const plans = db.all(`SELECT id, providerLimits FROM plans`);
      for (const plan of plans) {
        let providerLimits = {};
        try {
          providerLimits = JSON.parse(plan.providerLimits || "{}") || {};
        } catch {
          providerLimits = {};
        }
        const blocked = Object.entries(providerLimits)
          .filter(([, value]) => Number(value) === 0)
          .map(([id]) => String(id).toLowerCase());
        const limits = JSON.stringify({
          rules: [],
          blocked: { providers: blocked, models: [] },
          allowOnly: emptyLimitLists(),
        });
        db.run(`UPDATE plans SET limits = ? WHERE id = ?`, [limits, plan.id]);
      }
    }
  },
};
