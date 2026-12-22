import crypto from "node:crypto";
import bcrypt from "bcryptjs";

const ADMIN_USERNAME = process.env.ADMIN_USERNAME?.trim().toLowerCase() || "admin";

export function ensureAdminUser(adapter) {
  const existing = adapter.get(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`);
  if (existing) return;
  const password = process.env.INITIAL_PASSWORD;
  if (!password) {
    console.warn("[DB][access] INITIAL_PASSWORD missing, admin user not created");
    return;
  }
  const now = new Date().toISOString();
  adapter.run(
    `INSERT INTO users(id, username, passwordHash, role, planId, isActive, tokenLimit, providerLimits, createdAt, updatedAt)
     VALUES(?, ?, ?, 'admin', NULL, 1, NULL, NULL, ?, ?)`,
    [crypto.randomUUID(), ADMIN_USERNAME, bcrypt.hashSync(password, 10), now, now]
  );
  console.log(`[DB][access] admin user ${ADMIN_USERNAME} created`);
}
