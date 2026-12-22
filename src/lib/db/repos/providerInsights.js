// Pure aggregation helpers for the "Provider insights" view. No DB access here:
// the route loads rows (SQL-aggregated where possible) and passes plain objects
// in, which keeps the bucketing and ranking logic unit-testable.

export const PERIODS = ["24h", "7d", "30d", "90d", "all"];

export const PERIOD_MS = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "90d": 90 * 24 * 60 * 60 * 1000,
  all: null,
};

export const ROLLUP_BUCKET_MS = 10 * 60 * 1000;
export const ROLLUP_LAG_MS = 15 * 60 * 1000;
export const LOCAL_ACCOUNT_KEY = "__local";
const ROLLUP_KEY_CHARS = 16;

// Bucket width per period: 24h gets 10-minute buckets, 7d hourly, longer ranges
// daily. "all" is capped to the last 90 days.
export const BUCKET_MS = {
  "24h": ROLLUP_BUCKET_MS,
  "7d": 60 * 60 * 1000,
  "30d": 24 * 60 * 60 * 1000,
  "90d": 24 * 60 * 60 * 1000,
  all: 24 * 60 * 60 * 1000,
};

export const ALL_HISTORY_MS = 90 * 24 * 60 * 60 * 1000;
export const CACHE_TTL_MS = 15 * 1000;
export const RECENT_LIMIT = 50;
export const TOP_LIMIT = 10;
export const PAGE_SIZE_OPTIONS = [10, 25, 50];
export const DEFAULT_PAGE_SIZE = 25;

const OK_STATUSES = new Set(["ok", "success"]);

export function isSuccessStatus(status) {
  return OK_STATUSES.has(String(status || "ok").toLowerCase());
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function resolveWindow(period, nowMs = Date.now()) {
  const p = PERIODS.includes(period) ? period : "7d";
  const span = p === "all" ? ALL_HISTORY_MS : PERIOD_MS[p];
  const bucketMs = BUCKET_MS[p];
  const end = nowMs;
  const start = end - span;
  const prevStart = start - span;
  const bucketCount = Math.ceil(span / bucketMs);
  const pointCount = bucketKeysBetween(start, end, bucketMs).length;
  return { period: p, start, end, prevStart, span, bucketMs, bucketCount, pointCount };
}

export function bucketKey(ms, bucketMs) {
  return Math.floor(ms / bucketMs) * bucketMs;
}

// Axis keys cover the window [startMs, endMs): the bucket that contains startMs
// through the bucket that contains endMs. That is one key more than the span
// divided by the bucket width when the start is not bucket aligned.
export function bucketKeysBetween(startMs, endMs, bucketMs) {
  const keys = [];
  const last = bucketKey(endMs, bucketMs);
  for (let t = bucketKey(startMs, bucketMs); t <= last; t += bucketMs) keys.push(t);
  return keys;
}

// SQLite stores UTC bucket keys as YYYY-MM-DDTHH:mm, without seconds or zone.
export function rollupKey(ms) {
  return new Date(bucketKey(ms, ROLLUP_BUCKET_MS)).toISOString().slice(0, ROLLUP_KEY_CHARS);
}

export function rollupKeyToMs(key) {
  return Date.parse(`${key}:00.000Z`);
}

export function rollupSyncWindow(nowMs, lastSyncedBucketMs = null) {
  const lagStart = nowMs - ROLLUP_LAG_MS;
  return {
    fromMs: bucketKey(Math.min(lastSyncedBucketMs ?? lagStart, lagStart), ROLLUP_BUCKET_MS),
    toMs: bucketKey(nowMs, ROLLUP_BUCKET_MS) + ROLLUP_BUCKET_MS,
  };
}

// End before the bucket containing the first row beyond the batch, unless
// the whole batch falls in one bucket. In that case include that whole bucket
// to guarantee forward progress even when timestamps are identical.
export function rollupChunkEnd(fromMs, toMs, nextTimestamp) {
  if (nextTimestamp == null) return toMs;
  const nextBucket = bucketKey(Date.parse(nextTimestamp), ROLLUP_BUCKET_MS);
  return Math.min(toMs, Math.max(fromMs + ROLLUP_BUCKET_MS, nextBucket));
}

// The series key reported for a rollup row. Filtering by connection shows the
// accounts of that connection; filtering by provider shows the accounts of that
// provider; otherwise one series per provider.
function seriesKeyFor(scopedByConnection, scopedByProvider, row) {
  if (scopedByConnection) return row.connectionId || row.provider || "unknown";
  if (scopedByProvider) return row.connectionId || LOCAL_ACCOUNT_KEY;
  return row.provider || "unknown";
}

export function aggregateRollupSeries(rows, { win, connectionId, provider }) {
  const bucketMs = win.bucketMs;
  const scopedByConnection = Boolean(connectionId);
  const scopedByProvider = Boolean(provider);

  const seriesByBucket = new Map();
  const sparkByProvider = new Map();
  const bucketErrors = new Map();
  for (const r of rows) {
    const bucketStart = bucketKey(rollupKeyToMs(r.bucket), bucketMs);
    if (!Number.isFinite(bucketStart)) continue;
    const provId = r.provider || "unknown";
    bucketErrors.set(bucketStart, (bucketErrors.get(bucketStart) || 0) + num(r.errors));

    if (!sparkByProvider.has(provId)) sparkByProvider.set(provId, new Map());
    const sk = sparkByProvider.get(provId);
    const sp = sk.get(bucketStart) || { tokens: 0, requests: 0, cost: 0 };
    sp.tokens += num(r.promptTokens) + num(r.completionTokens);
    sp.requests += num(r.requests);
    sp.cost += num(r.cost);
    sk.set(bucketStart, sp);

    const key = seriesKeyFor(scopedByConnection, scopedByProvider, r);
    if (!seriesByBucket.has(bucketStart)) seriesByBucket.set(bucketStart, new Map());
    const bmap = seriesByBucket.get(bucketStart);
    const cur = bmap.get(key) || { tokens: 0, requests: 0, cost: 0 };
    cur.tokens += num(r.promptTokens) + num(r.completionTokens);
    cur.requests += num(r.requests);
    cur.cost += num(r.cost);
    bmap.set(key, cur);
  }

  const first = bucketKey(win.start, bucketMs);
  const points = [];
  const lastPoint = bucketKey(win.end, bucketMs);
  for (let t = first; t <= lastPoint; t += bucketMs) {
    const bmap = seriesByBucket.get(t);
    const point = { t: new Date(t).toISOString(), tokens: 0, requests: 0, cost: 0, errors: 0, bySeries: {} };
    if (bmap) {
      for (const [k, s] of bmap) {
        point.bySeries[k] = s;
        point.tokens += s.tokens;
        point.requests += s.requests;
        point.cost += s.cost;
      }
    }
    if (bucketErrors.has(t)) point.errors = bucketErrors.get(t);
    points.push(point);
  }

  return {
    points,
    sparkline(provId) {
      const sk = sparkByProvider.get(provId) || new Map();
      const out = [];
      for (let t = first; t <= lastPoint; t += bucketMs) {
        const s = sk.get(t) || { tokens: 0, requests: 0, cost: 0 };
        out.push({ t: new Date(t).toISOString(), ...s });
      }
      return out;
    },
  };
}

export function maskApiKey(key) {
  if (!key || typeof key !== "string") return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 12) return trimmed.charAt(0) + "***";
  // Same shape as the existing UI mask (usageRepo.maskApiKey): first 8,
  // three stars, last 4.
  return trimmed.slice(0, 8) + "***" + trimmed.slice(-4);
}

export function emptyMetrics() {
  return {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    cost: 0,
    errors: 0,
  };
}

function addInto(target, row) {
  target.requests += 1;
  target.promptTokens += num(row.promptTokens);
  target.completionTokens += num(row.completionTokens);
  target.cachedTokens += num(row.cachedTokens);
  target.cost += num(row.cost);
  if (!isSuccessStatus(row.status)) target.errors += 1;
}

export function tokensOf(m) {
  return m.promptTokens + m.completionTokens;
}

export function errorRateOf(m) {
  return m.requests > 0 ? m.errors / m.requests : 0;
}

export function shareOf(part, total) {
  return total > 0 ? part / total : 0;
}

function metricValue(m, metric) {
  if (metric === "requests") return m.requests;
  if (metric === "cost") return m.cost;
  if (metric === "errors") return m.errors;
  return tokensOf(m);
}

function heatmapCell(ts) {
  const d = new Date(ts);
  return d.getUTCDay() * 24 + d.getUTCHours();
}

// rows: { timestamp, provider, connectionId, apiKey, model, status,
//         promptTokens, completionTokens, cachedTokens, cost,
//         clientTool, clientIp, latencyMs }
export function aggregateProviderInsights(rows, opts = {}) {
  const {
    period = "7d",
    nowMs = Date.now(),
    connectionId = null,
    provider = null,
    connectionNames = {},
    providerNames = {},
    keyNames = {},
    recentLimit = RECENT_LIMIT,
    topLimit = TOP_LIMIT,
  } = opts;

  const win = resolveWindow(period, nowMs);
  const scoped = Boolean(connectionId || provider);
  const totals = emptyMetrics();
  const prevTotals = emptyMetrics();

  const providers = new Map();
  const series = new Map();
  const keyStats = new Map();
  const toolStats = new Map();
  const ipStats = new Map();
  const modelStats = new Map();
  const heatmap = new Array(7 * 24).fill(0);
  const recent = [];
  // The point list covers start through end inclusive (pointCount entries,
  // one more than the span divided by the bucket width when start is not
  // bucket aligned).
  const sparkKeys = bucketKeysBetween(win.start, win.end, win.bucketMs);

  const connName = (id) => {
    const c = connectionNames[id];
    return (c && (c.name || c.email)) || id;
  };

  for (const row of rows || []) {
    const ts = Date.parse(row.timestamp);
    if (!Number.isFinite(ts)) continue;
    const inPrev = ts >= win.prevStart && ts < win.start;
    const inCurrent = ts >= win.start && ts <= win.end;
    if (!inPrev && !inCurrent) continue;
    if (connectionId && row.connectionId !== connectionId) continue;
    if (provider && row.provider !== provider) continue;

    const provId = row.provider || "unknown";
    const provName = providerNames[provId] || provId;

    if (inPrev) {
      addInto(prevTotals, row);
      continue;
    }

    addInto(totals, row);

    let prov = providers.get(provId);
    if (!prov) {
      prov = {
        id: provId,
        displayName: provName,
        metrics: emptyMetrics(),
        connections: new Map(),
        spark: new Map(sparkKeys.map((k) => [k, emptyMetrics()])),
        lastUsedAt: null,
      };
      providers.set(provId, prov);
    }
    addInto(prov.metrics, row);
    if (prov.lastUsedAt === null || ts > prov.lastUsedAt) prov.lastUsedAt = ts;

    const spk = bucketKey(ts, win.bucketMs);
    if (prov.spark.has(spk)) addInto(prov.spark.get(spk), row);

    if (row.connectionId) {
      let conn = prov.connections.get(row.connectionId);
      if (!conn) {
        const names = connectionNames[row.connectionId] || {};
        conn = {
          id: row.connectionId,
          name: names.name || names.email || row.connectionId,
          email: names.email || null,
          metrics: emptyMetrics(),
          lastUsedAt: null,
        };
        prov.connections.set(row.connectionId, conn);
      }
      addInto(conn.metrics, row);
      if (conn.lastUsedAt === null || ts > conn.lastUsedAt) conn.lastUsedAt = ts;
    }

    let seriesKey;
    let seriesName;
    if (connectionId) {
      seriesKey = row.connectionId || provId;
      seriesName = row.connectionId ? connName(row.connectionId) : provName;
    } else if (provider) {
      seriesKey = row.connectionId || "__none";
      seriesName = row.connectionId ? connName(row.connectionId) : "Local (No Account)";
    } else {
      seriesKey = provId;
      seriesName = provName;
    }
    let ser = series.get(seriesKey);
    if (!ser) {
      ser = { key: seriesKey, name: seriesName, buckets: new Map() };
      series.set(seriesKey, ser);
    }
    const bk = bucketKey(ts, win.bucketMs);
    if (!ser.buckets.has(bk)) ser.buckets.set(bk, emptyMetrics());
    addInto(ser.buckets.get(bk), row);

    if (scoped) {
      const apiKeyVal = row.apiKey && typeof row.apiKey === "string" ? row.apiKey.trim() : null;
      if (apiKeyVal) {
        const keyId = apiKeyVal.slice(0, 8) + "|" + apiKeyVal.slice(-4);
        const masked = maskApiKey(apiKeyVal);
        const keyInfo = keyNames[apiKeyVal];
        const keyLabel = (keyInfo && keyInfo.name) || masked || "Unnamed key";
        let ks = keyStats.get(keyId);
        if (!ks) {
          ks = { id: keyId, name: keyLabel, masked, metrics: emptyMetrics(), lastUsedAt: null };
          keyStats.set(keyId, ks);
        }
        addInto(ks.metrics, row);
        if (ks.lastUsedAt === null || ts > ks.lastUsedAt) ks.lastUsedAt = ts;
      }

      const tool = row.clientTool || null;
      if (tool) {
        let ts2 = toolStats.get(tool);
        if (!ts2) { ts2 = { id: tool, metrics: emptyMetrics() }; toolStats.set(tool, ts2); }
        addInto(ts2.metrics, row);
      }

      const ip = row.clientIp || null;
      if (ip) {
        let is = ipStats.get(ip);
        if (!is) { is = { id: ip, metrics: emptyMetrics() }; ipStats.set(ip, is); }
        addInto(is.metrics, row);
      }

      const model = row.model || "unknown";
      let ms = modelStats.get(model);
      if (!ms) { ms = { id: model, metrics: emptyMetrics() }; modelStats.set(model, ms); }
      addInto(ms.metrics, row);

      heatmap[heatmapCell(ts)] += 1;
    }

    recent.push({
      timestamp: row.timestamp,
      provider: provId,
      providerName: provName,
      connectionId: row.connectionId || null,
      connectionName: row.connectionId ? connName(row.connectionId) : null,
      model: row.model || null,
      keyName: row.apiKey ? ((keyNames[row.apiKey.trim()] && keyNames[row.apiKey.trim()].name) || maskApiKey(row.apiKey)) : null,
      tool: row.clientTool || null,
      clientIp: row.clientIp || null,
      promptTokens: num(row.promptTokens),
      completionTokens: num(row.completionTokens),
      cachedTokens: num(row.cachedTokens),
      cost: num(row.cost),
      status: row.status || "ok",
      latencyMs: Number.isFinite(row.latencyMs) ? row.latencyMs : null,
    });
  }

  const totalTokens = tokensOf(totals);
  const totalRequests = totals.requests;
  const totalCost = totals.cost;

  const shareBy = (m) => ({
    tokens: shareOf(tokensOf(m), totalTokens),
    requests: shareOf(m.requests, totalRequests),
    cost: shareOf(m.cost, totalCost),
  });

  const providerList = [...providers.values()]
    .map((p) => ({
      id: p.id,
      displayName: p.displayName,
      requests: p.metrics.requests,
      promptTokens: p.metrics.promptTokens,
      completionTokens: p.metrics.completionTokens,
      cachedTokens: p.metrics.cachedTokens,
      tokens: tokensOf(p.metrics),
      cost: p.metrics.cost,
      errors: p.metrics.errors,
      errorRate: errorRateOf(p.metrics),
      share: shareOf(tokensOf(p.metrics), totalTokens),
      shareBy: shareBy(p.metrics),
      lastUsedAt: p.lastUsedAt !== null ? new Date(p.lastUsedAt).toISOString() : null,
      sparkline: sparkKeys.map((k) => {
        const m = p.spark.get(k) || emptyMetrics();
        return { t: new Date(k).toISOString(), tokens: tokensOf(m), requests: m.requests, cost: m.cost };
      }),
      connections: [...p.connections.values()]
        .map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          requests: c.metrics.requests,
          promptTokens: c.metrics.promptTokens,
          completionTokens: c.metrics.completionTokens,
          cachedTokens: c.metrics.cachedTokens,
          tokens: tokensOf(c.metrics),
          cost: c.metrics.cost,
          errors: c.metrics.errors,
          errorRate: errorRateOf(c.metrics),
          share: shareOf(tokensOf(c.metrics), totalTokens),
          shareBy: shareBy(c.metrics),
          lastUsedAt: c.lastUsedAt !== null ? new Date(c.lastUsedAt).toISOString() : null,
        }))
        .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests),
    }))
    .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests);

  const seriesInfo = [...series.values()].map((s) => ({ key: s.key, name: s.name }));
  const seriesOut = sparkKeys.map((k) => {
    const point = { t: new Date(k).toISOString(), tokens: 0, requests: 0, cost: 0, errors: 0, bySeries: {} };
    for (const s of series.values()) {
      const m = s.buckets.get(k) || emptyMetrics();
      point.bySeries[s.key] = { tokens: tokensOf(m), requests: m.requests, cost: m.cost };
      point.tokens += tokensOf(m);
      point.requests += m.requests;
      point.cost += m.cost;
      point.errors += m.errors;
    }
    return point;
  });

  const ranked = (map, metric) => [...map.values()]
    .map((e) => {
      const value = metricValue(e.metrics, metric);
      const total = metricValue(totals, metric);
      return {
        id: e.id,
        name: e.name || e.id,
        ...(e.masked !== undefined ? { masked: e.masked } : {}),
        requests: e.metrics.requests,
        tokens: tokensOf(e.metrics),
        promptTokens: e.metrics.promptTokens,
        completionTokens: e.metrics.completionTokens,
        cachedTokens: e.metrics.cachedTokens,
        cost: e.metrics.cost,
        errors: e.metrics.errors,
        share: shareOf(value, total),
        ...(e.lastUsedAt !== undefined
          ? { lastUsedAt: e.lastUsedAt !== null ? new Date(e.lastUsedAt).toISOString() : null }
          : {}),
      };
    })
    .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests || String(a.id).localeCompare(String(b.id)))
    .slice(0, topLimit);

  const keys = [...keyStats.values()]
    .map((e) => ({
      id: e.id,
      name: e.name,
      masked: e.masked,
      requests: e.metrics.requests,
      tokens: tokensOf(e.metrics),
      promptTokens: e.metrics.promptTokens,
      completionTokens: e.metrics.completionTokens,
      cachedTokens: e.metrics.cachedTokens,
      cost: e.metrics.cost,
      share: shareOf(tokensOf(e.metrics), totalTokens),
      lastUsedAt: e.lastUsedAt !== null ? new Date(e.lastUsedAt).toISOString() : null,
    }))
    .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests)
    .slice(0, topLimit);

  recent.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));

  return {
    period: win.period,
    from: new Date(win.start).toISOString(),
    to: new Date(win.end).toISOString(),
    bucketMs: win.bucketMs,
    totals: {
      ...totals,
      tokens: totalTokens,
      errorRate: errorRateOf(totals),
      previous: {
        ...prevTotals,
        tokens: tokensOf(prevTotals),
        errorRate: errorRateOf(prevTotals),
      },
    },
    providers: providerList,
    seriesInfo,
    series: seriesOut,
    consumers: scoped
      ? {
          keys,
          tools: ranked(toolStats, "tokens"),
          ips: ranked(ipStats, "tokens"),
          models: ranked(modelStats, "tokens"),
        }
      : undefined,
    heatmap: scoped ? heatmap : undefined,
    recent: scoped ? recent.slice(0, recentLimit) : undefined,
  };
}

// Delta percent against the previous equal period. A missing or zero previous
// value returns null instead of a misleading +100%.
export function deltaPct(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

export function withDeltas(totals) {
  const prev = totals.previous || {};
  return {
    ...totals,
    deltas: {
      requests: deltaPct(totals.requests, prev.requests),
      tokens: deltaPct(tokensOf(totals), tokensOf(prev)),
      cost: deltaPct(totals.cost, prev.cost),
      errorRate: deltaPct(errorRateOf(totals), errorRateOf(prev)),
    },
  };
}

export function paginate(items, page, pageSize) {
  const size = PAGE_SIZE_OPTIONS.includes(Number(pageSize)) ? Number(pageSize) : DEFAULT_PAGE_SIZE;
  const total = (items || []).length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (current - 1) * size;
  return {
    items: (items || []).slice(start, start + size),
    page: current,
    pageSize: size,
    total,
    totalPages: pages,
  };
}
