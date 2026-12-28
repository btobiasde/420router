import { v4 as uuidv4 } from "uuid";
import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { activeModels, alignSteps, normalizeSteps } from "@/lib/combos/steps.js";

function rowToCombo(row) {
  if (!row) return null;
  const models = parseJson(row.models, []);
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    models,
    steps: alignSteps(normalizeSteps(parseJson(row.steps, [])), models),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// Steps win over models; a models list alone keeps the steps it still matches.
function resolveRoute(data, currentSteps = []) {
  if (Array.isArray(data.steps)) {
    const steps = normalizeSteps(data.steps);
    return { steps, models: activeModels(steps) };
  }
  const models = data.models || [];
  return { steps: alignSteps(currentSteps, models), models };
}

export async function getCombos() {
  const db = await getAdapter();
  const rows = db.all(`SELECT * FROM combos ORDER BY createdAt ASC`);
  return rows.map(rowToCombo);
}

export async function getComboById(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM combos WHERE id = ?`, [id]);
  return rowToCombo(row);
}

export async function getComboByName(name) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM combos WHERE name = ?`, [name]);
  return rowToCombo(row);
}

export async function createCombo(data) {
  const db = await getAdapter();
  const now = new Date().toISOString();
  const combo = {
    id: uuidv4(),
    name: data.name,
    kind: data.kind || null,
    ...resolveRoute(data),
    createdAt: now,
    updatedAt: now,
  };
  db.run(
    `INSERT INTO combos(id, name, kind, models, steps, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?, ?)`,
    [combo.id, combo.name, combo.kind, stringifyJson(combo.models), stringifyJson(combo.steps), combo.createdAt, combo.updatedAt]
  );
  return combo;
}

export async function updateCombo(id, data) {
  const db = await getAdapter();
  let result = null;
  db.transaction(() => {
    const row = db.get(`SELECT * FROM combos WHERE id = ?`, [id]);
    if (!row) return;
    const current = rowToCombo(row);
    const route = data.steps || data.models ? resolveRoute(data, current.steps) : {};
    const merged = { ...current, ...data, ...route, updatedAt: new Date().toISOString() };
    db.run(
      `UPDATE combos SET name = ?, kind = ?, models = ?, steps = ?, updatedAt = ? WHERE id = ?`,
      [merged.name, merged.kind, stringifyJson(merged.models || []), stringifyJson(merged.steps || []), merged.updatedAt, id]
    );
    result = merged;
  });
  return result;
}

export async function deleteCombo(id) {
  const db = await getAdapter();
  const res = db.run(`DELETE FROM combos WHERE id = ?`, [id]);
  return (res?.changes ?? 0) > 0;
}
