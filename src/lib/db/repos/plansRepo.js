import crypto from "node:crypto";
import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

function rowToPlan(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    tokenLimit: row.tokenLimit == null ? null : Number(row.tokenLimit),
    providerLimits: parseJson(row.providerLimits, {}) || {},
    limits: row.limits == null || row.limits === "" ? null : parseJson(row.limits, null),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listPlans() {
  const db = await getAdapter();
  return db.all(`SELECT * FROM plans ORDER BY name ASC`).map(rowToPlan);
}

export async function getPlanById(id) {
  if (!id) return null;
  const db = await getAdapter();
  return rowToPlan(db.get(`SELECT * FROM plans WHERE id = ?`, [id]));
}

export async function createPlan({ name, tokenLimit = null, providerLimits = {}, limits = null }) {
  const db = await getAdapter();
  const now = new Date().toISOString();
  const plan = {
    id: crypto.randomUUID(),
    name,
    tokenLimit,
    providerLimits: providerLimits || {},
    limits: limits || null,
    createdAt: now,
    updatedAt: now,
  };
  db.run(
    `INSERT INTO plans(id, name, tokenLimit, providerLimits, limits, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?, ?)`,
    [
      plan.id,
      plan.name,
      plan.tokenLimit,
      stringifyJson(plan.providerLimits),
      plan.limits == null ? null : stringifyJson(plan.limits),
      plan.createdAt,
      plan.updatedAt,
    ]
  );
  return plan;
}

export async function updatePlan(id, patch) {
  const db = await getAdapter();
  const current = await getPlanById(id);
  if (!current) return null;
  const next = {
    ...current,
    ...patch,
    providerLimits: patch.providerLimits != null ? patch.providerLimits : current.providerLimits,
    limits: Object.prototype.hasOwnProperty.call(patch, "limits") ? patch.limits : current.limits,
    updatedAt: new Date().toISOString(),
  };
  db.run(
    `UPDATE plans SET name = ?, tokenLimit = ?, providerLimits = ?, limits = ?, updatedAt = ? WHERE id = ?`,
    [
      next.name,
      next.tokenLimit,
      stringifyJson(next.providerLimits || {}),
      next.limits == null ? null : stringifyJson(next.limits),
      next.updatedAt,
      id,
    ]
  );
  return rowToPlan(db.get(`SELECT * FROM plans WHERE id = ?`, [id]));
}

// Templates are copied into accounts on apply; planId on a user is only
// informational, so deleting a template never blocks on references.
export async function deletePlan(id) {
  const db = await getAdapter();
  const res = db.run(`DELETE FROM plans WHERE id = ?`, [id]);
  return { ok: (res?.changes ?? 0) > 0 };
}
