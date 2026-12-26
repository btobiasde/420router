// Keep fast mode and context price bands separate. NULL identifies legacy
// rows for the batched repair. Older images can continue inserting rows.
export default {
  version: 13,
  name: "usage-rollup-speed",
  up(db) {
    const columns = db.all(`PRAGMA table_info(usageRollup)`).map((c) => c.name);
    if (!columns.length) return;
    if (!columns.includes("speed")) db.exec("ALTER TABLE usageRollup ADD COLUMN speed TEXT");
    if (!columns.includes("contextFloor")) db.exec("ALTER TABLE usageRollup ADD COLUMN contextFloor INTEGER");
  },
};
