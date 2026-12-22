import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { hashApiKey, recordingSince, statusLabel, summarizeErrors } from "@/lib/db/repos/requestErrorsRepo.js";
import { getScheduleState } from "@/lib/accountSchedule/state.js";
import { errorRateOf } from "./errors.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const HOUR_CHARS = 13;
const BUCKET_CHARS = 16;
const TOP_LIMIT = 6;
// An account counts as unhealthy only on fresh evidence: the last hour, and
// more than a stray failure.
const MIN_FAILURES = 3;
const FAILING_RATE = 0.5;
const DEGRADED_RATE = 0.1;
const DISK_WARN_RATIO = 0.9;
const PROBE_STALE_MS = 10 * 60 * 1000;
const SEVERITY_ORDER = { danger: 0, warning: 1, info: 2 };
const AUTH_STATUSES = new Set([401, 403]);

const iso = (ms) => new Date(ms).toISOString();
const bucketOf = (ms) => iso(ms).slice(0, BUCKET_CHARS - 1) + "0";

const SUMS = `SUM(requests) requests, SUM(promptTokens) promptTokens, SUM(completionTokens) completionTokens,
  SUM(cachedTokens) cachedTokens, SUM(cost) cost`;

const metric = (r) => ({
  requests: Number(r?.requests) || 0,
  tokens: (Number(r?.promptTokens) || 0) + (Number(r?.completionTokens) || 0),
  promptTokens: Number(r?.promptTokens) || 0,
  completionTokens: Number(r?.completionTokens) || 0,
  cachedTokens: Number(r?.cachedTokens) || 0,
  cost: Number(r?.cost) || 0,
});

const slim = ({ requests, tokens, cost }) => ({ requests, tokens, cost });
const byCost = (a, b) => b.cost - a.cost || b.requests - a.requests;

function withRates(m, failed, succeededWhileRecording) {
  return {
    ...m,
    failed,
    errorRate: failed === null ? null : errorRateOf(failed, succeededWhileRecording),
    cacheHitRate: m.promptTokens > 0 ? Math.min(1, m.cachedTokens / m.promptTokens) : null,
  };
}

export function accountState({ active, offHours = false, requests, failed, requestsLastHour, failedLastHour }) {
  if (!active) return "off";
  const rate = errorRateOf(failedLastHour, requestsLastHour);
  if (failedLastHour >= MIN_FAILURES && rate >= FAILING_RATE) return "failing";
  if (failedLastHour >= MIN_FAILURES && rate >= DEGRADED_RATE) return "degraded";
  if (offHours) return "scheduled";
  return requests + failed === 0 ? "idle" : "ok";
}

export function buildAttention({ accounts, probes, disk }) {
  const items = [];
  const byProvider = Map.groupBy(accounts.filter((a) => a.active), (a) => a.provider);
  for (const [provider, list] of byProvider) {
    const bad = list.filter((a) => a.state === "failing" || a.state === "degraded");
    if (!bad.length) continue;
    const failing = bad.some((a) => a.state === "failing");
    const needsSignIn = bad.some((a) => AUTH_STATUSES.has(a.lastErrorStatus));
    const who = list.length === 1 || bad.length > 1 ? list[0].providerName : `${list[0].providerName} (${bad[0].name})`;
    items.push({
      id: `account:${provider}`,
      severity: failing || needsSignIn ? "danger" : "warning",
      title: needsSignIn ? `${who} needs a new sign-in` : `${who} ${failing ? "is failing" : "has raised errors"}`,
      detail: `${bad.length > 1 ? `${bad.length} of ${list.length} accounts affected. ` : ""}Last error: ${bad[0].lastErrorLabel || "unknown"}.`,
      href: `/dashboard/providers/${encodeURIComponent(provider)}`,
    });
  }
  for (const p of probes) {
    if (p.status !== "error") continue;
    items.push({ id: `probe:${p.connectionId}`, severity: "warning", title: `Speed probe failed for ${p.name}`, detail: "The latest probe got no usable answer.", href: "/dashboard/probes" });
  }
  if (disk && disk.usedRatio >= DISK_WARN_RATIO) {
    items.push({ id: "disk", severity: "warning", title: "Server disk is almost full", detail: `${Math.round(disk.usedRatio * 100)}% used, ${Math.round(disk.freeBytes / 1e9)} GB free.`, href: "/dashboard/live" });
  }
  return items.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/**
 * Last 24 hourly slots (the running hour included) against the same stretch one
 * day earlier. `names` comes from loadDisplayNames().
 */
export function buildOverview(db, names, { disk = null, nowMs = Date.now() } = {}) {
  const startMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS - 23 * HOUR_MS;
  const prevStartMs = startMs - DAY_MS;
  const split = bucketOf(startMs);
  const prevEnd = bucketOf(nowMs - DAY_MS);
  const lastHour = bucketOf(nowMs - HOUR_MS);
  const sinceMs = Date.parse(recordingSince(db, nowMs));

  const source = usageSource(db, iso(prevStartMs));
  const rows = db.all(
    `SELECT CASE WHEN bucket >= ? THEN substr(bucket, 1, ${HOUR_CHARS}) ELSE 'previous' END AS slot,
            bucket >= ? AS recent, bucket >= ? AS recorded, model, apiKey, connectionId, ${SUMS}
       FROM ${source.sql} WHERE bucket >= ? OR bucket <= ?
      GROUP BY slot, recent, recorded, model, apiKey, connectionId`,
    [split, lastHour, bucketOf(sinceMs), ...source.params, split, prevEnd]
  );

  const add = (map, key, r) => {
    const cur = map.get(key) || { requests: 0, tokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, cost: 0 };
    const m = metric(r);
    for (const k of Object.keys(cur)) cur[k] += m[k];
    map.set(key, cur);
  };
  const totals = new Map(); const slots = new Map(); const models = new Map(); const keys = new Map(); const conns = new Map();
  const connLastHour = new Map(); const connRecorded = new Map();
  let recordedRequests = 0;
  for (const r of rows) {
    if (r.slot === "previous") { add(totals, "previous", r); continue; }
    add(totals, "current", r);
    add(slots, r.slot, r);
    add(models, r.model || "unknown", r);
    if (r.apiKey) add(keys, hashApiKey(r.apiKey), r);
    add(conns, r.connectionId, r);
    const n = Number(r.requests) || 0;
    if (r.recent) connLastHour.set(r.connectionId, (connLastHour.get(r.connectionId) || 0) + n);
    if (r.recorded) {
      recordedRequests += n;
      connRecorded.set(r.connectionId, (connRecorded.get(r.connectionId) || 0) + n);
    }
  }

  const failures = summarizeErrors(db, HOUR_CHARS, { sinceIso: iso(startMs) });
  const failed = failures.total;
  const failedSlots = new Map(failures.by("slot").map((r) => [r.id, r.count]));
  const failedBy = new Map(failures.by("connectionId").map((r) => [r.id, r]));
  const failedLastHour = new Map(summarizeErrors(db, HOUR_CHARS, { sinceIso: iso(nowMs - HOUR_MS) }).by("connectionId").map((r) => [r.id, r.count]));

  const prevMetric = totals.get("previous") || metric(null);
  const prevKnown = sinceMs <= prevStartMs;
  const prevFailed = prevKnown
    ? summarizeErrors(db, HOUR_CHARS, { sinceIso: iso(prevStartMs), untilIso: iso(nowMs - DAY_MS) }).total
    : null;

  const series = Array.from({ length: 24 }, (_, i) => {
    const t = iso(startMs + i * HOUR_MS);
    const slot = t.slice(0, HOUR_CHARS);
    return { t, ...slim(slots.get(slot) || metric(null)), failed: failedSlots.get(slot) || 0 };
  });

  const accounts = names.connections.map((c) => {
    const requests = conns.get(c.id)?.requests || 0;
    const errors = failedBy.get(c.id);
    const active = c.isActive !== false;
    const schedule = active ? getScheduleState(c, nowMs) : null;
    return {
      connectionId: c.id,
      provider: c.provider,
      providerName: names.provider(c.provider),
      name: names.account(c.id),
      active,
      requests,
      failed: errors?.count || 0,
      errorRate: errorRateOf(errors?.count || 0, connRecorded.get(c.id) || 0),
      scheduleLabel: schedule?.label || null,
      lastErrorAt: errors?.lastAt || null,
      lastErrorStatus: errors?.lastStatus || null,
      lastErrorLabel: errors ? statusLabel(errors.lastStatus) : null,
      state: accountState({
        active, offHours: schedule?.open === false, requests, failed: errors?.count || 0,
        requestsLastHour: connLastHour.get(c.id) || 0, failedLastHour: failedLastHour.get(c.id) || 0,
      }),
    };
  }).sort((a, b) => Number(b.active) - Number(a.active) || b.requests - a.requests);

  const activeIds = new Set(accounts.filter((a) => a.active).map((a) => a.connectionId));
  const probes = db.all(
    `SELECT p.connectionId, p.accountName, p.tps, p.ttftMs, p.timestamp, p.status FROM probes p
       JOIN (SELECT connectionId, MAX(timestamp) AS at FROM probes WHERE timestamp >= ? GROUP BY connectionId) l
         ON l.connectionId = p.connectionId AND l.at = p.timestamp`,
    [iso(nowMs - PROBE_STALE_MS)]
  ).filter((p) => activeIds.has(p.connectionId))
    .map((p) => ({ connectionId: p.connectionId, name: p.accountName || names.account(p.connectionId), tps: p.tps, ttftMs: p.ttftMs, at: p.timestamp, status: p.status }));

  const top = (map, label) => [...map.entries()].map(([id, m]) => ({ ...label(id), ...slim(m) })).sort(byCost).slice(0, TOP_LIMIT);

  return {
    generatedAt: iso(nowMs),
    recordingSince: iso(sinceMs),
    totals: withRates(totals.get("current") || metric(null), failed, recordedRequests),
    previous: withRates(prevMetric, prevFailed, prevMetric.requests),
    series,
    topModels: top(models, (model) => ({ model })),
    topKeys: top(keys, (hash) => ({ name: names.key(hash) })),
    accounts,
    attention: buildAttention({ accounts, probes, disk }),
    probes,
  };
}
