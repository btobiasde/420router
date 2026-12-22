// Storage for probe tasks. Synchronous like the probe store: the claim has to
// be a single statement so two containers on one file cannot both win it.

import { getAdapter } from "@/lib/db/driver.js";

const EDITABLE = ["name", "enabled", "provider", "connectionId", "model", "prompt", "maxTokens", "intervalSec", "timeoutSec", "revision", "updatedAt"];
const COLUMNS = ["id", ...EDITABLE, "lastRunAt", "createdAt"];

const toTask = (row) => (row ? { ...row, enabled: !!row.enabled } : null);
const toValue = (v) => (typeof v === "boolean" ? Number(v) : v ?? null);

export function createTaskStore(db) {
  return {
    list() {
      return db.all(`SELECT * FROM probeTasks ORDER BY createdAt, id`).map(toTask);
    },
    get(id) {
      return toTask(db.get(`SELECT * FROM probeTasks WHERE id = ?`, [id]));
    },
    create(task) {
      db.run(
        `INSERT INTO probeTasks(${COLUMNS.join(", ")}) VALUES(${COLUMNS.map(() => "?").join(", ")})`,
        COLUMNS.map((c) => toValue(task[c])),
      );
    },
    update(task) {
      db.run(
        `UPDATE probeTasks SET ${EDITABLE.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`,
        [...EDITABLE.map((c) => toValue(task[c])), task.id],
      );
    },
    remove(id) {
      db.run(`DELETE FROM probeTasks WHERE id = ?`, [id]);
    },
    // True only for the one caller that saw the current lastRunAt while no
    // other run holds the lease. An abandoned lease expires by itself.
    claim(id, seenLastRunAt, nowIso, leaseUntilIso) {
      return db.run(
        `UPDATE probeTasks SET lastRunAt = ?, leaseUntil = ? WHERE id = ? AND lastRunAt IS ? AND (leaseUntil IS NULL OR leaseUntil <= ?)`,
        [nowIso, leaseUntilIso, id, seenLastRunAt ?? null, nowIso],
      ).changes === 1;
    },
    release(id, leaseUntilIso) {
      db.run(`UPDATE probeTasks SET leaseUntil = NULL WHERE id = ? AND leaseUntil = ?`, [id, leaseUntilIso]);
    },
  };
}

export async function ensureTaskStore() {
  return createTaskStore(await getAdapter());
}
