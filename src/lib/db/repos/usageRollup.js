// One 10-minute rollup of usageHistory for every dashboard aggregate.
//
// usageHistory grows by tens of thousands of rows per day, and better-sqlite3
// is synchronous: a scan over it stops every LLM stream in the process until it
// is done. Readers therefore go through usageSource(), which takes finished
// buckets from the rollup and only the recent tail from the raw table. The
// result is exact at any time; a stale rollup only makes the tail longer.

import { MODEL_PRICING, PROVIDER_PRICING } from "open-sse/providers/pricing.js";
import {
  ROLLUP_BUCKET_MS,
  ROLLUP_LAG_MS,
  bucketKey,
  rollupKey,
  rollupChunkEnd,
} from "./providerInsights.js";

export const ROLLUP_TABLE = "usageRollup";

// All buckets before this instant (ms) are final in the rollup. Written in the
// same transaction as the buckets, so it is valid across restarts and while two
// containers share the database during a deploy.
export const ROLLUP_CURSOR_KEY = "usageRollupCursorV1";

// Earlier windows have been checked for missing speed and context bands.
export const SPEED_CURSOR_KEY = "usageRollupSpeedCursorV1";
// The longest Insights period. Nothing else reads the speed of older rows.
export const SPEED_LOOKBACK_MS = 60 * 24 * 60 * 60 * 1000;

// Small batches with a pause at least as long as the work before it: streams
// and other database writers get their turn during the first backfill.
const SYNC_BATCH_ROWS = 300;
const SYNC_MIN_PAUSE_MS = 5;
const SYNC_INTERVAL_MS = 5 * 60 * 1000;
const SYNC_START_DELAY_MS = 15 * 1000;

const DIMENSIONS = [
  "bucket", "provider", "connectionId", "apiKey", "clientTool", "clientIp", "model",
  "endpoint", "requestedModel", "routedModel", "rule", "savers", "speed", "contextFloor",
];
const SUMS = [
  "requests", "promptTokens", "completionTokens", "cachedTokens", "cacheWriteTokens",
  "uncachedTokens", "rtkTokens", "headroomTokens", "cost", "errors",
];
const COLUMNS = [...DIMENSIONS, ...SUMS, "lastAt"].join(", ");

const positiveJson = (column, ...paths) =>
  `MAX(0, COALESCE(${paths.map((p) => `json_extract(${column},'$.${p}')`).join(", ")}, 0))`;
const CACHE_READ = positiveJson("tokens", "cached_tokens", "cache_read_input_tokens");
const CACHE_WRITE = positiveJson("tokens", "cache_creation_input_tokens");
const RTK_BYTES_PER_TOKEN = "4.0";

// Keep one band per built-in threshold, not one row per prompt length. A
// band starts one token above its threshold, just as in calculateCostFromTokens.
const contextThresholds = [...new Set([MODEL_PRICING, ...Object.values(PROVIDER_PRICING)]
  .flatMap((table) => Object.values(table).map((rates) => rates?.long_context?.threshold))
  .filter((n) => Number.isSafeInteger(n) && n > 0))].sort((a, b) => b - a);
const CONTEXT_FLOOR = contextThresholds.length
  ? `CASE ${contextThresholds.map((n) => `WHEN promptTokens > ${n} THEN ${n + 1}`).join(" ")} ELSE 0 END`
  : "0";

// One usageHistory row in rollup shape. Token splits that are clamped or
// rounded per request (uncached, RTK estimate) are computed here, before
// summing, so the sums equal a per-request calculation.
const RAW_SELECT = `SELECT substr(timestamp,1,15)||'0' AS bucket,
    COALESCE(provider,'unknown') AS provider,
    COALESCE(connectionId,'') AS connectionId,
    COALESCE(apiKey,'') AS apiKey,
    COALESCE(json_extract(meta,'$.clientTool'),'') AS clientTool,
    COALESCE(clientIp,'') AS clientIp,
    COALESCE(model,'') AS model,
    COALESCE(endpoint,'') AS endpoint,
    COALESCE(json_extract(meta,'$.requestedModel'),'') AS requestedModel,
    COALESCE(json_extract(meta,'$.routedModel'),'') AS routedModel,
    COALESCE(json_extract(meta,'$.savings.rule'),'') AS rule,
    COALESCE(json_extract(meta,'$.savings.savers'),'') AS savers,
    CASE WHEN json_extract(tokens,'$.speed') = 'fast' THEN 'fast' ELSE '' END AS speed,
    ${CONTEXT_FLOOR} AS contextFloor,
    1 AS requests,
    COALESCE(promptTokens,0) AS promptTokens,
    COALESCE(completionTokens,0) AS completionTokens,
    ${CACHE_READ} AS cachedTokens,
    ${CACHE_WRITE} AS cacheWriteTokens,
    MAX(0, COALESCE(promptTokens,0) - ${CACHE_READ} - ${CACHE_WRITE}) AS uncachedTokens,
    ROUND(${positiveJson("meta", "savings.rtkBytesSaved")} / ${RTK_BYTES_PER_TOKEN}) AS rtkTokens,
    ${positiveJson("meta", "savings.headroomTokensSaved")} AS headroomTokens,
    COALESCE(cost,0) AS cost,
    CASE WHEN COALESCE(status,'ok') IN ('ok','success') THEN 0 ELSE 1 END AS errors,
    timestamp AS lastAt
  FROM usageHistory INDEXED BY idx_uh_ts`;

const REPLACE_WINDOW_DELETE = `DELETE FROM ${ROLLUP_TABLE} WHERE bucket >= ? AND bucket < ?`;
const REPLACE_WINDOW_INSERT = `INSERT INTO ${ROLLUP_TABLE} (${COLUMNS})
  SELECT ${DIMENSIONS.join(", ")}, ${SUMS.map((c) => `SUM(${c})`).join(", ")}, MAX(lastAt)
    FROM (${RAW_SELECT} WHERE timestamp >= ? AND timestamp < ?)
   GROUP BY ${DIMENSIONS.join(", ")}`;

const iso = (ms) => new Date(ms).toISOString();

function rollupReady(db) {
  return Boolean(db.get(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`, [ROLLUP_TABLE]));
}

function readCursor(db, key = ROLLUP_CURSOR_KEY) {
  const ms = Number(db.get(`SELECT value FROM _meta WHERE key = ?`, [key])?.value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function writeCursor(db, ms, key = ROLLUP_CURSOR_KEY) {
  db.run(
    `INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, String(ms)]
  );
}

/**
 * Usage since `sinceIso` as a FROM source: `SELECT ... FROM ${source.sql}`.
 * Put source.params before the parameters of any WHERE that follows.
 *
 * @returns {{ sql: string, params: string[] }}
 */
export function usageSource(db, sinceIso) {
  const sinceMs = Date.parse(sinceIso);
  const firstFullBucketMs = Math.ceil(sinceMs / ROLLUP_BUCKET_MS) * ROLLUP_BUCKET_MS;
  const cursorMs = readCursor(db);
  if (cursorMs === null || !Number.isFinite(sinceMs) || cursorMs <= firstFullBucketMs) {
    return { sql: `(${RAW_SELECT} WHERE timestamp >= ?)`, params: [sinceIso] };
  }
  const parts = [
    `SELECT ${COLUMNS} FROM ${ROLLUP_TABLE} WHERE bucket >= ? AND bucket < ?`,
    `${RAW_SELECT} WHERE timestamp >= ?`,
  ];
  const params = [rollupKey(firstFullBucketMs), rollupKey(cursorMs), iso(cursorMs)];
  if (firstFullBucketMs > sinceMs) {
    parts.push(`${RAW_SELECT} WHERE timestamp >= ? AND timestamp < ?`);
    params.push(sinceIso, iso(firstFullBucketMs));
  }
  return { sql: `(${parts.join(" UNION ALL ")})`, params };
}

/** Move recorded usage to a rotated API key secret. Call inside a transaction. */
export function reassignRollupApiKey(db, oldSecret, newSecret) {
  if (!rollupReady(db)) return;
  db.run(`UPDATE ${ROLLUP_TABLE} SET apiKey = ? WHERE apiKey = ?`, [newSecret, oldSecret]);
}

// Walk [fromMs, toMs) in windows of about SYNC_BATCH_ROWS history rows, pausing
// between them.
async function eachChunk(db, fromMs, toMs, work) {
  while (fromMs < toMs) {
    const startedAt = performance.now();
    const next = db.get(
      `SELECT timestamp FROM usageHistory WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp ASC LIMIT 1 OFFSET ?`,
      [iso(fromMs), iso(toMs), SYNC_BATCH_ROWS]
    );
    const endMs = rollupChunkEnd(fromMs, toMs, next?.timestamp);
    db.transaction(() => work(fromMs, endMs));
    fromMs = endMs;
    if (fromMs < toMs) {
      const pause = Math.max(SYNC_MIN_PAUSE_MS, performance.now() - startedAt);
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

function replaceWindow(db, fromMs, toMs) {
  db.run(REPLACE_WINDOW_DELETE, [rollupKey(fromMs), rollupKey(toMs)]);
  db.run(REPLACE_WINDOW_INSERT, [iso(fromMs), iso(toMs)]);
}

// Rebuild everything from the cursor up to and including the current bucket.
// The cursor stops ROLLUP_LAG_MS behind now, so each bucket is rebuilt once more
// after it closed and late writes are picked up. The first run starts at the
// beginning of the history.
async function rebuildFromCursor(db, nowMs) {
  let fromMs = readCursor(db);
  if (fromMs === null) {
    const first = Date.parse(db.get(`SELECT MIN(timestamp) AS first FROM usageHistory`)?.first ?? "");
    if (!Number.isFinite(first)) return;
    fromMs = bucketKey(first, ROLLUP_BUCKET_MS);
  }
  const toMs = bucketKey(nowMs, ROLLUP_BUCKET_MS) + ROLLUP_BUCKET_MS;
  const settledMs = bucketKey(nowMs - ROLLUP_LAG_MS, ROLLUP_BUCKET_MS);

  await eachChunk(db, fromMs, toMs, (startMs, endMs) => {
    replaceWindow(db, startMs, endMs);
    writeCursor(db, Math.min(endMs, settledMs));
  });
}

// Follow the cursor and check the rows written without a speed (see migration
// 013). Only windows with fast or long-context requests are rebuilt; others stay as
// they are. An older image writes at or after the cursor, so never behind this.
async function repairSpeed(db, nowMs) {
  const toMs = readCursor(db);
  if (toMs === null) return;
  const oldestMs = bucketKey(nowMs - SPEED_LOOKBACK_MS, ROLLUP_BUCKET_MS);
  const fromMs = Math.max(oldestMs, readCursor(db, SPEED_CURSOR_KEY) ?? oldestMs);

  await eachChunk(db, fromMs, toMs, (startMs, endMs) => {
    const unchecked = db.get(
      `SELECT 1 AS ok FROM ${ROLLUP_TABLE} WHERE bucket >= ? AND bucket < ? AND (speed IS NULL OR contextFloor IS NULL) LIMIT 1`,
      [rollupKey(startMs), rollupKey(endMs)]
    );
    const needsRepair = unchecked && db.get(
      `SELECT 1 AS ok FROM usageHistory INDEXED BY idx_uh_ts
        WHERE timestamp >= ? AND timestamp < ? AND (json_extract(tokens,'$.speed') = 'fast' OR ${CONTEXT_FLOOR} > 0) LIMIT 1`,
      [iso(startMs), iso(endMs)]
    );
    if (needsRepair) replaceWindow(db, startMs, endMs);
    writeCursor(db, endMs, SPEED_CURSOR_KEY);
  });
}

const state = (globalThis.__usageRollup ??= { task: null, timer: null });

/** Bring the rollup up to date. Concurrent callers share one run. */
export function syncRollup(db, nowMs = Date.now()) {
  if (state.task) return state.task;
  if (!rollupReady(db)) return Promise.resolve();
  state.task = rebuildFromCursor(db, nowMs)
    .then(() => repairSpeed(db, nowMs))
    .catch((error) => console.error("[DB] usage rollup sync failed:", error?.message || error))
    .finally(() => { state.task = null; });
  return state.task;
}

export function startUsageRollupSync(getDb) {
  if (state.timer) return;
  const tick = () => getDb().then((db) => syncRollup(db)).catch((error) => {
    console.error("[DB] usage rollup sync failed:", error?.message || error);
  });
  setTimeout(tick, SYNC_START_DELAY_MS).unref?.();
  state.timer = setInterval(tick, SYNC_INTERVAL_MS);
  state.timer.unref?.();
}
