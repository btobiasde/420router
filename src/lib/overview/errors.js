import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { listErrors, recordingSince, statusLabel, summarizeErrors } from "@/lib/db/repos/requestErrorsRepo.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const ERROR_PERIODS = {
  "24h": { spanMs: DAY_MS, stepMs: HOUR_MS },
  "7d": { spanMs: 7 * DAY_MS, stepMs: DAY_MS },
  "30d": { spanMs: 30 * DAY_MS, stepMs: DAY_MS },
};
export const ERROR_PAGE_SIZES = [25, 50, 100];
const HOUR_CHARS = 13;
const DAY_CHARS = 10;

export const errorRateOf = (failed, succeeded) => (failed + succeeded > 0 ? failed / (failed + succeeded) : 0);

/** Failed attempts of a period. `names` comes from loadDisplayNames(). */
export function buildErrorReport(db, { period, provider = null, connectionId = null, model = null, status = null, page = 1, pageSize = 25 }, names, nowMs = Date.now()) {
  const { spanMs, stepMs } = ERROR_PERIODS[period];
  const lastSlot = Math.floor(nowMs / stepMs) * stepMs;
  const startMs = lastSlot - spanMs + stepMs;
  const filter = { sinceIso: new Date(startMs).toISOString(), provider, connectionId, model, status };
  const since = recordingSince(db, nowMs);

  // Successes from before recording started have no matching failures and would
  // make the rate look better than it is.
  const countFrom = new Date(Math.max(startMs, Date.parse(since))).toISOString();
  const source = usageSource(db, countFrom);
  const where = [];
  const params = [...source.params];
  if (provider) { where.push("provider = ?"); params.push(provider); }
  if (connectionId) { where.push("connectionId = ?"); params.push(connectionId); }
  if (model) { where.push("model = ?"); params.push(model); }
  const succeededBy = new Map(db.all(
    `SELECT provider, SUM(requests) AS n FROM ${source.sql} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} GROUP BY provider`,
    params
  ).map((r) => [r.provider, Number(r.n) || 0]));

  const chars = stepMs === HOUR_MS ? HOUR_CHARS : DAY_CHARS;
  const failures = summarizeErrors(db, chars, filter);
  const failed = failures.total;
  const succeeded = [...succeededBy.values()].reduce((sum, n) => sum + n, 0);

  const slots = new Map(failures.by("slot").map((r) => [r.id, r.count]));
  const series = [];
  for (let t = startMs; t <= lastSlot; t += stepMs) {
    const iso = new Date(t).toISOString();
    series.push({ t: iso, count: slots.get(iso.slice(0, chars)) || 0 });
  }

  const totalPages = Math.max(1, Math.ceil(failed / pageSize));
  const current = Math.min(page, totalPages);
  const items = listErrors(db, filter, { limit: pageSize, offset: (current - 1) * pageSize }).map((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    provider: r.provider,
    providerName: names.provider(r.provider),
    model: r.model,
    requestedModel: r.requestedModel,
    connectionId: r.connectionId || null,
    accountName: r.connectionId ? names.account(r.connectionId) : null,
    keyName: names.key(r.keyHash),
    clientTool: r.clientTool,
    status: r.status,
    label: statusLabel(r.status),
    message: r.message,
    durationMs: r.durationMs,
  }));

  return {
    period,
    recordingSince: since,
    summary: {
      failed,
      succeeded,
      errorRate: errorRateOf(failed, succeeded),
      byStatus: failures.by("status").map((r) => ({ status: r.id, label: statusLabel(r.id), count: r.count })),
      byProvider: failures.by("provider").map((r) => ({
        provider: r.id, name: names.provider(r.id), count: r.count,
        succeeded: succeededBy.get(r.id) || 0, errorRate: errorRateOf(r.count, succeededBy.get(r.id) || 0),
      })),
      byModel: failures.by("model").slice(0, 10).map((r) => ({ model: r.id, count: r.count })),
    },
    series,
    items,
    pagination: { page: current, pageSize, totalItems: failed, totalPages },
  };
}
