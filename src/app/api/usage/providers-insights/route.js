import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { requireUsageViewer } from "@/lib/auth/currentUser";
import { getProviderConnections, getProviderNodes, getApiKeys } from "@/lib/localDb";
import { getAdapter } from "@/lib/db/driver.js";
import {
  PERIODS,
  CACHE_TTL_MS,
  RECENT_LIMIT,
  ROLLUP_BUCKET_MS,
  LOCAL_ACCOUNT_KEY,
  rollupKey,
  rollupKeyToMs,
  aggregateRollupSeries,
  PAGE_SIZE_OPTIONS,
  TOP_LIMIT,
  resolveWindow,
  maskApiKey,
  deltaPct,
  errorRateOf,
  paginate,
} from "@/lib/db/repos/providerInsights.js";
import { ROLLUP_TABLE, syncRollup } from "@/lib/db/repos/usageRollup.js";
import { getProviderByAlias, AI_PROVIDERS } from "@/shared/constants/providers";

export const dynamic = "force-dynamic";

// In-memory response cache keyed by user + normalized query. The rollup makes
// the SQL cheap already, but a 7d view still reads every rollup row of its
// window, so a 15 s TTL keeps repeated views snappy.
const CACHE_KEY = "__providerInsightsCache";
const cache = (globalThis[CACHE_KEY] ??= new Map());
const CACHE_MAX_ENTRIES = 200;

const LOCAL_ACCOUNT_NAME = "Local (No Account)";

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseJson(str) {
  if (!str) return {};
  try { return JSON.parse(str) || {}; } catch { return {}; }
}

function ok(data) {
  return NextResponse.json({ success: true, data, message: "" }, { status: 200 });
}

function fail(message, status) {
  return NextResponse.json({ success: false, data: null, message }, { status });
}

function keyId(raw) {
  return createHash("sha1").update(raw).digest("hex").slice(0, 12);
}

function cachedTokensOf(tokens) {
  const t = parseJson(tokens);
  return num(t.cached_tokens ?? t.cache_read_input_tokens);
}

function metricTotals(row) {
  const requests = num(row && row.requests);
  const errors = num(row && row.errors);
  const promptTokens = num(row && row.promptTokens);
  const completionTokens = num(row && row.completionTokens);
  return {
    requests,
    promptTokens,
    completionTokens,
    cachedTokens: num(row && row.cachedTokens),
    cost: num(row && row.cost),
    errors,
    tokens: promptTokens + completionTokens,
    errorRate: errorRateOf({ requests, errors }),
  };
}

function emptyAcc() {
  return { requests: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, cost: 0, errors: 0 };
}

function addMetric(acc, r) {
  acc.requests += num(r.requests);
  acc.promptTokens += num(r.promptTokens);
  acc.completionTokens += num(r.completionTokens);
  acc.cachedTokens += num(r.cachedTokens);
  acc.cost += num(r.cost);
  acc.errors += num(r.errors);
}

async function loadNames() {
  const [connections, nodes, keys] = await Promise.all([
    getProviderConnections().catch(() => []),
    getProviderNodes().catch(() => []),
    getApiKeys().catch(() => []),
  ]);
  const connectionNames = {};
  for (const c of connections || []) {
    connectionNames[c.id] = { name: c.name || c.email || c.id, email: c.email || null };
  }
  const providerNames = {};
  for (const n of nodes || []) {
    if (n.id && n.name) providerNames[n.id] = n.name;
  }
  const keyNames = {};
  for (const k of keys || []) {
    if (k.key) keyNames[k.key.trim()] = { realKey: k.key, name: k.name || null };
  }
  return { connectionNames, providerNames, keyNames };
}

function providerDisplayName(id, providerNames) {
  if (providerNames[id]) return providerNames[id];
  const cfg = getProviderByAlias(id) || AI_PROVIDERS[id];
  return cfg?.name || id;
}

function parseQuery(searchParams) {
  const period = searchParams.get("period") || "7d";
  if (!PERIODS.includes(period)) return { error: "Invalid period" };

  const connectionId = (searchParams.get("connectionId") || "").trim() || null;
  const provider = (searchParams.get("provider") || "").trim() || null;

  const pageSizeRaw = searchParams.get("pageSize");
  let pageSize = null;
  if (pageSizeRaw != null && pageSizeRaw !== "") {
    const n = Number(pageSizeRaw);
    if (!PAGE_SIZE_OPTIONS.includes(n)) return { error: "Invalid pageSize" };
    pageSize = n;
  }

  const pageRaw = searchParams.get("page");
  let page = 1;
  if (pageRaw != null && pageRaw !== "") {
    const n = Number(pageRaw);
    if (!Number.isInteger(n) || n < 1) return { error: "Invalid page" };
    page = n;
  }

  return { period, connectionId, provider, page, pageSize };
}

function scopeWhere({ connectionId, provider, fromKey, toKey }) {
  const where = ["bucket >= ?", "bucket < ?"];
  const params = [fromKey, toKey];
  if (connectionId) { where.push("connectionId = ?"); params.push(connectionId); }
  if (provider) { where.push("provider = ?"); params.push(provider); }
  return { sql: `WHERE ${where.join(" AND ")}`, params };
}

function totalsOf(db, where) {
  const row = db.get(
    `SELECT SUM(requests) requests, SUM(promptTokens) promptTokens, SUM(completionTokens) completionTokens,
            SUM(cachedTokens) cachedTokens, SUM(cost) cost, SUM(errors) errors
       FROM ${ROLLUP_TABLE} ${where.sql}`,
    where.params
  ) || {};
  return metricTotals(row);
}

function shareBy(m, totals) {
  return {
    tokens: totals.tokens > 0 ? m.tokens / totals.tokens : 0,
    requests: totals.requests > 0 ? m.requests / totals.requests : 0,
    cost: totals.cost > 0 ? m.cost / totals.cost : 0,
  };
}

function seriesFor(db, { win, connectionId, provider }) {
  const where = scopeWhere({
    connectionId,
    provider,
    fromKey: rollupKey(win.start),
    toKey: rollupKey(win.end + ROLLUP_BUCKET_MS),
  });
  const rows = db.all(
    `SELECT bucket, provider, connectionId, requests, promptTokens, completionTokens, cost, errors
       FROM ${ROLLUP_TABLE} ${where.sql}`,
    where.params
  );
  return aggregateRollupSeries(rows, { win, connectionId, provider });
}

function consumersFor(db, { win, connectionId, provider, keyNames, page, pageSize }) {
  const where = scopeWhere({
    connectionId,
    provider,
    fromKey: rollupKey(win.start),
    toKey: rollupKey(win.end + ROLLUP_BUCKET_MS),
  });

  const rows = db.all(
    `SELECT apiKey, clientTool, clientIp, model, SUM(requests) requests, SUM(promptTokens) promptTokens,
            SUM(completionTokens) completionTokens, SUM(cachedTokens) cachedTokens,
            SUM(cost) cost, SUM(errors) errors
       FROM ${ROLLUP_TABLE} ${where.sql}
      GROUP BY apiKey, clientTool, clientIp, model`,
    where.params
  );

  const keyInfoById = new Map();
  for (const [raw, info] of Object.entries(keyNames)) {
    keyInfoById.set(keyId(raw), { name: info.name, masked: maskApiKey(info.realKey || raw) });
  }
  const keys = new Map();
  const tools = new Map();
  const ips = new Map();
  const models = new Map();
  const totalAcc = emptyAcc();

  for (const r of rows) {
    addMetric(totalAcc, r);
    const rawKey = r.apiKey && typeof r.apiKey === "string" ? r.apiKey.trim() : null;
    const targets = [
      [keys, rawKey ? keyId(rawKey) : null],
      [tools, r.clientTool],
      [ips, r.clientIp],
      [models, r.model || "unknown"],
    ];
    for (const [map, id] of targets) {
      if (!id) continue;
      let cur = map.get(id);
      if (!cur) { cur = emptyAcc(); map.set(id, cur); }
      addMetric(cur, r);
    }
  }
  const total = metricTotals(totalAcc);

  const ranked = (map, labelFn, extraFn) => [...map.entries()]
    .map(([id, m]) => {
      const t = metricTotals(m);
      return {
        id,
        name: labelFn(id),
        requests: t.requests,
        tokens: t.tokens,
        promptTokens: t.promptTokens,
        completionTokens: t.completionTokens,
        cachedTokens: t.cachedTokens,
        cost: t.cost,
        errors: t.errors,
        share: total.tokens > 0 ? t.tokens / total.tokens : 0,
        shareBy: shareBy(t, total),
        ...(extraFn ? extraFn(id) : {}),
      };
    })
    .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests || String(a.id).localeCompare(String(b.id)))
    .slice(0, TOP_LIMIT);

  // Consumers are keyed by a short hash of the raw key: the raw key must
  // never reach the client, and a truncated mask can collide between keys
  // that share a prefix and suffix. The label comes from the key name when
  // the key still exists, else from the mask.
  const keyLabel = (id) => {
    const info = keyInfoById.get(id);
    if (!info) return id;
    return info.name || info.masked || "Unnamed key";
  };
  const keyList = ranked(keys, keyLabel, (id) => {
    const info = keyInfoById.get(id);
    return { masked: true, keyMasked: info ? info.masked : null };
  });

  const heatmap = new Array(7 * 24).fill(0);
  const dayHourRows = db.all(
    `SELECT substr(bucket,1,10) day, substr(bucket,12,2) hour, SUM(requests) requests
       FROM ${ROLLUP_TABLE} ${where.sql} GROUP BY day, hour`,
    where.params
  );
  for (const h of dayHourRows) {
    const d = new Date(`${h.day}T00:00:00.000Z`);
    heatmap[d.getUTCDay() * 24 + (Number(h.hour) || 0)] += num(h.requests);
  }

  const recentWhere = scopeWhere({
    connectionId,
    provider,
    fromKey: new Date(win.start).toISOString(),
    toKey: new Date(win.end + 1000).toISOString(),
  });
  const rawRecent = db.all(
    `SELECT timestamp, provider, model, connectionId, apiKey, status, promptTokens, completionTokens, cost, tokens, meta, clientIp
       FROM usageHistory ${recentWhere.sql.replace(/bucket/g, "timestamp")}
      ORDER BY timestamp DESC LIMIT ?`,
    [...recentWhere.params, RECENT_LIMIT]
  );

  const recent = rawRecent.map((r) => {
    const meta = parseJson(r.meta);
    const raw = r.apiKey && typeof r.apiKey === "string" ? r.apiKey.trim() : null;
    const latency = meta.latencyMs ?? meta.latency ?? null;
    return {
      timestamp: r.timestamp,
      model: r.model || null,
      provider: r.provider || null,
      connectionId: r.connectionId || null,
      keyName: raw ? keyLabel(keyId(raw)) : null,
      keyMasked: maskApiKey(raw),
      tool: meta.clientTool || null,
      clientIp: r.clientIp || meta.clientIp || null,
      promptTokens: num(r.promptTokens),
      completionTokens: num(r.completionTokens),
      cachedTokens: cachedTokensOf(r.tokens),
      cost: num(r.cost),
      status: r.status || "ok",
      latencyMs: typeof latency === "number" ? latency : null,
    };
  });

  const paged = paginate(recent, page, pageSize);

  return {
    consumers: {
      keys: keyList,
      tools: ranked(tools, (id) => id),
      ips: ranked(ips, (id) => id),
      models: ranked(models, (id) => id),
    },
    heatmap,
    recent: paged.items,
    recentPagination: {
      page: paged.page,
      pageSize: paged.pageSize,
      total: paged.total,
      totalPages: paged.totalPages,
    },
  };
}

function buildResponse(db, { query, nowMs, names }) {
  const win = resolveWindow(query.period, nowMs);
  const { connectionNames, providerNames, keyNames } = names;
  syncRollup(db, nowMs);

  const endKey = rollupKey(win.end + ROLLUP_BUCKET_MS);
  const current = scopeWhere({ connectionId: query.connectionId, provider: query.provider, fromKey: rollupKey(win.start), toKey: endKey });
  const previous = scopeWhere({ connectionId: query.connectionId, provider: query.provider, fromKey: rollupKey(win.prevStart), toKey: rollupKey(win.start) });

  const totals = totalsOf(db, current);
  const prevTotals = totalsOf(db, previous);

  const providerRows = db.all(
    `SELECT provider, SUM(requests) requests, SUM(promptTokens) promptTokens, SUM(completionTokens) completionTokens,
            SUM(cachedTokens) cachedTokens, SUM(cost) cost, SUM(errors) errors, MAX(bucket) last
       FROM ${ROLLUP_TABLE} ${current.sql} GROUP BY provider`,
    current.params
  );
  const connRows = db.all(
    `SELECT provider, connectionId, SUM(requests) requests, SUM(promptTokens) promptTokens,
            SUM(completionTokens) completionTokens, SUM(cachedTokens) cachedTokens,
            SUM(cost) cost, SUM(errors) errors, MAX(bucket) last
       FROM ${ROLLUP_TABLE} ${current.sql} AND connectionId IS NOT NULL GROUP BY provider, connectionId`,
    current.params
  );

  const connsByProvider = new Map();
  for (const r of connRows) {
    const provId = r.provider || "unknown";
    if (!connsByProvider.has(provId)) connsByProvider.set(provId, []);
    connsByProvider.get(provId).push(r);
  }

  const series = seriesFor(db, { win, connectionId: query.connectionId, provider: query.provider });

  const providers = providerRows.map((r) => {
    const provId = r.provider || "unknown";
    const m = metricTotals(r);
    const conns = (connsByProvider.get(provId) || []).map((c) => {
      const cm = metricTotals(c);
      const cn = connectionNames[c.connectionId] || {};
      return {
        id: c.connectionId,
        name: cn.name || cn.email || c.connectionId,
        email: cn.email || null,
        requests: cm.requests,
        promptTokens: cm.promptTokens,
        completionTokens: cm.completionTokens,
        cachedTokens: cm.cachedTokens,
        tokens: cm.tokens,
        cost: cm.cost,
        errors: cm.errors,
        errorRate: cm.errorRate,
        share: totals.tokens > 0 ? cm.tokens / totals.tokens : 0,
        shareBy: shareBy(cm, totals),
        lastUsedAt: c.last ? new Date(rollupKeyToMs(c.last)).toISOString() : null,
      };
    }).sort((a, b) => b.tokens - a.tokens || b.requests - a.requests);

    return {
      id: provId,
      displayName: providerDisplayName(provId, providerNames),
      requests: m.requests,
      promptTokens: m.promptTokens,
      completionTokens: m.completionTokens,
      cachedTokens: m.cachedTokens,
      tokens: m.tokens,
      cost: m.cost,
      errors: m.errors,
      errorRate: m.errorRate,
      share: totals.tokens > 0 ? m.tokens / totals.tokens : 0,
      shareBy: shareBy(m, totals),
      lastUsedAt: r.last ? new Date(rollupKeyToMs(r.last)).toISOString() : null,
      sparkline: series.sparkline(provId),
      connections: conns,
    };
  }).sort((a, b) => b.tokens - a.tokens || b.requests - a.requests);

  // Series legend: per provider when unfiltered; per account when filtered by
  // provider or by connection. Accounts in scope get stable series colors.
  const seriesInfo = [];
  if (query.connectionId) {
    const seen = new Set();
    for (const point of series.points) {
      for (const key of Object.keys(point.bySeries)) {
        if (seen.has(key)) continue;
        seen.add(key);
        if (key === LOCAL_ACCOUNT_KEY) { seriesInfo.push({ key, name: LOCAL_ACCOUNT_NAME }); continue; }
        const cn = connectionNames[key] || {};
        seriesInfo.push({ key, name: cn.name || cn.email || key });
      }
    }
  } else if (query.provider) {
    const seen = new Map();
    for (const point of series.points) {
      for (const key of Object.keys(point.bySeries)) {
        if (seen.has(key)) continue;
        if (key === LOCAL_ACCOUNT_KEY) { seen.set(key, LOCAL_ACCOUNT_NAME); continue; }
        const cn = connectionNames[key] || {};
        seen.set(key, cn.name || cn.email || key);
      }
    }
    for (const [key, name] of seen) seriesInfo.push({ key, name });
  } else {
    for (const p of providers) seriesInfo.push({ key: p.id, name: p.displayName });
  }

  const scoped = Boolean(query.connectionId || query.provider);
  const totalsOut = {
    ...totals,
    previous: prevTotals,
    deltas: {
      requests: deltaPct(totals.requests, prevTotals.requests),
      tokens: deltaPct(totals.tokens, prevTotals.tokens),
      cost: deltaPct(totals.cost, prevTotals.cost),
      errorRate: deltaPct(totals.errorRate, prevTotals.errorRate),
    },
  };

  return {
    period: win.period,
    from: new Date(win.start).toISOString(),
    to: new Date(win.end).toISOString(),
    bucketMs: win.bucketMs,
    totals: totalsOut,
    providers,
    seriesInfo,
    series: series.points,
    ...(scoped
      ? consumersFor(db, { win, connectionId: query.connectionId, provider: query.provider, keyNames, page: query.page, pageSize: query.pageSize })
      : {}),
  };
}

export async function GET(request) {
  const session = await requireUsageViewer();
  if (!session) return fail("Unauthorized", 401);

  try {
    const { searchParams } = new URL(request.url);
    const query = parseQuery(searchParams);
    if (query.error) return fail(query.error, 400);

    const cacheKey = JSON.stringify([
      session.userId || session.username || "admin",
      query.period,
      query.provider || "",
      query.connectionId || "",
      query.page,
      query.pageSize || "",
    ]);
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return ok(hit.value);
    }

    const db = await getAdapter();
    const names = await loadNames();
    const nowMs = Date.now();
    const data = buildResponse(db, { query, nowMs, names });

    if (cache.size >= CACHE_MAX_ENTRIES) cache.clear();
    cache.set(cacheKey, { at: Date.now(), value: data });
    return ok(data);
  } catch (error) {
    console.error("[API] Provider insights failed:", error);
    return fail("Failed to load provider insights", 500);
  }
}
