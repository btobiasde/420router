// Pure aggregation for the probe dashboard: stored probe rows in, dashboard
// payload out. No I/O, so every number here is unit-testable with fixed
// timestamps.

const BUCKET_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const RECENT_LIMIT = 60;
// Each chart point is the median of its bucket:
// 5 minutes in the day view, 15 minutes in the week view.
const DAY_STEP = 5 * BUCKET_MS;
const WEEK_STEP = 15 * BUCKET_MS;

function atOf(row) {
  return row.at ?? Date.parse(row.timestamp);
}

function isBusy(row) {
  return !row.ok && row.status === "busy";
}

function finite(values) {
  return values.filter((x) => typeof x === "number" && Number.isFinite(x));
}

function pick(sorted, p) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null;
}

// Typed arrays sort numerically without a comparator, which matters here: a
// week of rows is sorted several times per dashboard refresh.
function sortNumbers(values) {
  return Float64Array.from(finite(values)).sort();
}

export function percentile(values, p) {
  return pick(sortNumbers(values), p);
}

export function median(values) {
  return percentile(values, 0.5);
}

export function mean(values) {
  const v = finite(values);
  if (!v.length) return null;
  return Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10;
}

export function summarize(rows) {
  const list = (rows || []).filter(Boolean);
  const ok = list.filter((r) => r.ok);
  const busy = list.filter(isBusy);
  const failed = list.filter((r) => !r.ok && !isBusy(r));
  const finished = ok.length + failed.length;
  const tps = sortNumbers(ok.map((r) => r.tps));
  const ttft = sortNumbers(ok.map((r) => r.ttftMs));
  return {
    count: list.length,
    ok: ok.length,
    failed: failed.length,
    busy: busy.length,
    successRate: finished > 0 ? Math.round((ok.length / finished) * 1000) / 10 : null,
    tpsMedian: pick(tps, 0.5),
    tpsP10: pick(tps, 0.1),
    tpsP90: pick(tps, 0.9),
    ttftP50: pick(ttft, 0.5),
    ttftP90: pick(ttft, 0.9),
    totalP50: median(ok.map((r) => r.totalMs)),
    outputTokensMean: mean(ok.map((r) => r.outputTokens)),
  };
}

// Buckets of `stepMs` from the window start to now. Buckets without a probe
// stay null so the chart shows gaps instead of a line drawn across them.
export function buildSeries(rows, { nowMs, windowMs, stepMs }) {
  const step = stepMs || BUCKET_MS;
  const nowBucket = Math.floor(nowMs / step) * step;
  const count = Math.ceil(windowMs / step);
  const windowStart = nowBucket - (count - 1) * step;
  const buckets = new Map();
  for (const row of rows || []) {
    const at = atOf(row);
    if (!Number.isFinite(at) || at < windowStart) continue;
    const key = Math.floor(at / step) * step;
    if (!buckets.has(key)) buckets.set(key, []);
    if (row.ok) buckets.get(key).push(row.tps);
  }
  const series = [];
  for (let i = 0; i < count; i++) {
    const t = windowStart + i * step;
    series.push({ t: new Date(t).toISOString(), tpsMedian: median(buckets.get(t) || []) });
  }
  return series;
}

function accountSummary(entry, { nowMs, daySince, weekSince }) {
  const day = entry.rows.filter((r) => atOf(r) >= daySince);
  const week = entry.rows.filter((r) => atOf(r) >= weekSince);
  const last = entry.rows[entry.rows.length - 1] || null;
  return {
    connectionId: entry.connectionId,
    accountName: entry.accountName,
    taskId: entry.taskId,
    taskName: entry.taskName,
    model: last?.model ?? null,
    day: summarize(day),
    week: summarize(week),
    series: {
      day: buildSeries(day, { nowMs, windowMs: DAY_MS, stepMs: DAY_STEP }),
      week: buildSeries(week, { nowMs, windowMs: WEEK_MS, stepMs: WEEK_STEP }),
    },
    last: last ? {
      timestamp: last.timestamp, ok: last.ok, status: last.status, ttftMs: last.ttftMs, genMs: last.genMs,
      totalMs: last.totalMs, outputTokens: last.outputTokens, tps: last.tps, error: last.error,
    } : null,
  };
}

export function aggregateProbes(rows, { nowMs = Date.now(), taskNames = new Map() } = {}) {
  const list = rows || [];
  const daySince = nowMs - DAY_MS;
  const weekSince = nowMs - WEEK_MS;

  const nameOf = (r) => taskNames.get(r.taskId) ?? null;
  const byAccount = new Map();
  for (const r of list) {
    const key = `${r.taskId ?? ""}|${r.connectionId}`;
    if (!byAccount.has(key)) {
      byAccount.set(key, { connectionId: r.connectionId, accountName: r.accountName, taskId: r.taskId ?? null, taskName: nameOf(r), rows: [] });
    }
    byAccount.get(key).rows.push(r);
  }
  const accounts = [...byAccount.values()]
    .map((entry) => accountSummary(entry, { nowMs, daySince, weekSince }))
    .sort((a, b) => String(a.taskName || "").localeCompare(String(b.taskName || ""))
      || String(a.accountName || "").localeCompare(String(b.accountName || ""))
      || String(a.connectionId).localeCompare(String(b.connectionId)));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    accounts,
    recent: list.slice(-RECENT_LIMIT).reverse().map((r) => ({ ...r, taskId: r.taskId ?? null, taskName: nameOf(r) })),
  };
}

export const PROBE_WINDOWS = {
  day: { ms: DAY_MS, stepMs: DAY_STEP, label: "24H" },
  week: { ms: WEEK_MS, stepMs: WEEK_STEP, label: "7D" },
};
