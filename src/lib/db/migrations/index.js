// Migration registry — append new entries when schema changes.
// Each migration: { version: number, name: string, up(db): void }
// Versions MUST be unique and monotonically increasing.
import m001 from "./001-initial.js";
import m002 from "./002-access.js";
import m003 from "./003-access-v2.js";
import m004 from "./004-share-links.js";
import m005 from "./005-discord.js";
import m006 from "./006-user-admin.js";
import m007 from "./007-usage-history-aggregation-indexes.js";
import m008 from "./008-usage-history-provider-insights-indexes.js";
import m009 from "./009-probes.js";
import m010 from "./010-usage-rollup.js";
import m011 from "./011-probe-tasks.js";
import m012 from "./012-events.js";
import m013 from "./013-usage-rollup-speed.js";

// Versions need not be contiguous: the runner applies every migration above the
// stored schemaVersion, so a missing number is simply skipped. 004 shipped after
// 005 was already live: its table is also declared in schema.js, so the additive
// schema sync creates it on databases that are already past version 4.
export const MIGRATIONS = [m001, m002, m003, m004, m005, m006, m007, m008, m009, m010, m011, m012, m013].sort((a, b) => a.version - b.version);

export function latestVersion() {
  return MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;
}
