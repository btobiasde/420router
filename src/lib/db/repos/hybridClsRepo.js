import { getAdapter } from "../driver.js";
import { parseJson } from "../helpers/jsonCol.js";
import { ROLLUP_BUCKET_MS } from "./providerInsights.js";
import { validHybridClsPolicy } from "@/shared/constants/hybridCls.js";

const DAY_MS = 86400000;
const HOUR_MS = DAY_MS / 24;
export const CLS_PERIODS = { "24h": DAY_MS, "7d": 7 * DAY_MS, "30d": 30 * DAY_MS, "60d": 60 * DAY_MS };
const bucketAt = (ms) => Math.floor(ms / ROLLUP_BUCKET_MS) * ROLLUP_BUCKET_MS;

function binding(row) {
  if (!row) return null;
  const policy = parseJson(row.policy);
  return validHybridClsPolicy(policy) ? { ...row, enabled: row.enabled === 1, policy } : null;
}

export async function getClsBinding(connectionId) {
  const db = await getAdapter();
  return binding(db.get("SELECT * FROM hybridClsPolicies WHERE connectionId = ?", [connectionId]));
}

export async function listClsBindings() {
  const db = await getAdapter();
  return new Map(db.all("SELECT * FROM hybridClsPolicies").map((row) => [row.connectionId, binding(row)]));
}

export async function saveClsBinding({ connectionId, endpoint, model, enabled, policy, provider }) {
  const db = await getAdapter();
  db.transaction(() => {
    db.run(`INSERT INTO hybridClsPolicies(connectionId, endpoint, model, enabled, policy) VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(connectionId) DO UPDATE SET endpoint=excluded.endpoint, model=excluded.model,
      enabled=excluded.enabled, policy=excluded.policy`, [connectionId, endpoint, model, Number(enabled), JSON.stringify(policy)]);
    // Publish the verified model without changing any manually registered name or capabilities.
    if (enabled) {
      const entry = { providerAlias: provider, id: model, type: "llm", name: model };
      db.run("INSERT OR IGNORE INTO kv(scope, key, value) VALUES('customModels', ?, ?)",
        [`${provider}|${model}|llm`, JSON.stringify(entry)]);
    }
  });
}

const SUMS = ["requests", "cls", "standard", "hits", "diffs", "spills", "contextTokens", "queryTokens", "hippocampusTokens",
  "tttStepsRun", "retainedSpans", "evictedCandidates", "prefillMs", "queryMs"];
const PEAKS = ["peakRegisterBytes", "peakKvBytes", "peakAdapterBytes", "peakSessions"];
const COLUMNS = [...SUMS, ...PEAKS];
const UPSERT = `INSERT INTO hybridClsRollup(bucket, connectionId, model, reason, ${COLUMNS.join(", ")})
  VALUES(?, ?, ?, ?, ${COLUMNS.map(() => "?").join(", ")})
  ON CONFLICT(bucket, connectionId, model, reason) DO UPDATE SET
    ${SUMS.map((col) => `${col}=${col}+excluded.${col}`).join(", ")},
    ${PEAKS.map((col) => `${col}=MAX(${col}, excluded.${col})`).join(", ")}`;

export async function recordClsMetrics(connectionId, model, metrics, now = Date.now()) {
  const db = await getAdapter();
  const m = metrics;
  db.run(UPSERT, [bucketAt(now), connectionId, model, m?.reason ?? "unavailable",
    1, Number(m?.backend === "cls_v2"), Number(m?.backend === "standard_kv"),
    Number(!!m?.cacheHit), Number(!!m?.diff), Number(!!m?.spill),
    m?.contextTokens ?? 0, m?.queryTokens ?? 0, m?.hippocampusTokens ?? 0,
    m?.tttStepsRun ?? 0, m?.retainedSpans ?? 0, m?.evictedCandidates ?? 0,
    m?.prefillMs ?? 0, m?.queryMs ?? 0, m?.registerBytes ?? null, m?.kvBytes ?? null, m?.adapterBytes ?? null, m?.sessions ?? null]);
  db.run("DELETE FROM hybridClsRollup WHERE bucket < ?", [bucketAt(now - CLS_PERIODS["60d"])]);
}

// Aggregate from atomic counters, never average per-bucket averages. A missing
// metrics header must not look like a fast request or a zero-byte register.
const STATS = `COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(cls), 0) AS cls,
  COALESCE(SUM(standard), 0) AS standard, COALESCE(SUM(hits), 0) AS hits,
  COALESCE(SUM(diffs), 0) AS diffs, COALESCE(SUM(spills), 0) AS spills,
  COALESCE(SUM(CASE WHEN reason IN ('error', 'unavailable') THEN requests ELSE 0 END), 0) AS errors,
  SUM(CASE WHEN reason != 'unavailable' THEN contextTokens END) AS contextTokens,
  SUM(CASE WHEN reason != 'unavailable' THEN queryTokens END) AS queryTokens,
  SUM(CASE WHEN reason != 'unavailable' THEN tttStepsRun END) AS tttStepsRun,
  SUM(CASE WHEN reason != 'unavailable' THEN retainedSpans END) AS retainedSpans,
  SUM(CASE WHEN reason != 'unavailable' THEN evictedCandidates END) AS evictedCandidates,
  SUM(prefillMs) / NULLIF(SUM(cls+standard), 0) AS avgPrefillMs,
  SUM(queryMs) / NULLIF(SUM(cls), 0) AS avgQueryMs,
  1.0 * SUM(CASE WHEN cls > 0 THEN hippocampusTokens ELSE 0 END) / NULLIF(SUM(cls), 0) AS avgHippocampusTokens,
  ${PEAKS.map((col) => `MAX(${col}) AS ${col}`).join(", ")}`;

export async function getClsInsights({ period, connectionId, model }, now = Date.now()) {
  const db = await getAdapter();
  const start = bucketAt(now - CLS_PERIODS[period]);
  const end = bucketAt(now);
  const where = ["bucket BETWEEN ? AND ?"];
  const params = [start, end];
  if (connectionId) { where.push("connectionId = ?"); params.push(connectionId); }
  if (model) { where.push("model = ?"); params.push(model); }
  const source = `FROM hybridClsRollup WHERE ${where.join(" AND ")}`;
  const size = period === "24h" ? HOUR_MS : DAY_MS;
  const connections = db.all(`SELECT r.connectionId AS id, COALESCE(NULLIF(p.name, ''), r.connectionId) AS name
    FROM (SELECT DISTINCT connectionId FROM hybridClsRollup WHERE bucket BETWEEN ? AND ?) r
    LEFT JOIN providerConnections p ON p.id = r.connectionId ORDER BY name`, [start, end]);
  const models = db.all("SELECT DISTINCT model FROM hybridClsRollup WHERE bucket BETWEEN ? AND ? ORDER BY model", [start, end]);
  const series = db.all(`SELECT bucket - bucket % ? AS timeSlot, ${STATS} ${source} GROUP BY timeSlot ORDER BY timeSlot`, [size, ...params]);
  return {
    connections,
    models: models.map((row) => row.model),
    totals: db.get(`SELECT ${STATS} ${source}`, params),
    byReason: db.all(`SELECT reason, SUM(requests) AS count ${source} GROUP BY reason ORDER BY count DESC`, params),
    byModel: db.all(`SELECT model, ${STATS} ${source} GROUP BY model ORDER BY requests DESC`, params),
    series: series.map(({ timeSlot, ...stats }) => ({ bucket: new Date(timeSlot).toISOString(), ...stats })),
  };
}
