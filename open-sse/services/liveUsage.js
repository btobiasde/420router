// Pure aggregation for the live dashboard: window rows in, API payload out.
// No I/O, no globals beyond the injected pricing functions, so every number
// here is unit-testable with fixed timestamps.

import {
  listSessions,
  drainStatus,
  summarizeTimings,
  getLiveTimings,
  getLiveRingOldestAt,
} from "./liveSessions.js";
import { getPricingForModel, calculateCostFromTokens, assumedOneHourWrites } from "../providers/pricing.js";
import { getRouterHealth } from "./routerHealth.js";

const OTHER_KEY = "__other";
const TOP_MODELS = 5;

function num(v, fallback = 0) {
  return Number.isFinite(Number(v)) ? Number(v) : fallback;
}

function iso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.floor(p * v.length))];
}

function median(values) {
  return percentile(values, 0.5);
}

function mode(values) {
  const counts = new Map();
  let best = null;
  let bestCount = 0;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const c = (counts.get(v) || 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      bestCount = c;
      best = v;
    }
  }
  return best;
}

function deltaPct(current, previous) {
  if (!previous) return null;
  return ((current - previous) / previous) * 100;
}

function rowCost(row, pricingCache = null) {
  const providerKey = row.provider ?? null;
  const modelKey = row.model ?? null;
  const cacheKey = `${providerKey ?? ""}|${modelKey ?? ""}`;
  let pricing;
  if (pricingCache) {
    if (pricingCache.has(cacheKey)) {
      pricing = pricingCache.get(cacheKey);
    } else {
      pricing = getPricingForModel(providerKey, modelKey);
      pricingCache.set(cacheKey, pricing);
    }
  } else {
    pricing = getPricingForModel(providerKey, modelKey);
  }
  if (!pricing) return null;
  return calculateCostFromTokens(
    {
      prompt_tokens: row.contextTokens || 0,
      cached_tokens: row.cacheReadTokens || 0,
      cache_creation_input_tokens: row.cacheWriteTokens || 0,
      cache_creation_1h_input_tokens: assumedOneHourWrites(row.provider, row.cacheWriteTokens),
      completion_tokens: row.outTokens || 0,
      speed: row.speed,
    },
    pricing,
    row.at,
  );
}

function tokS(rows, periodSeconds = 60) {
  let out = 0;
  for (const r of rows) {
    out += r.outTokens || 0;
  }
  return periodSeconds > 0 ? out / periodSeconds : 0;
}

function isOk(row) {
  return row.ok !== false;
}

function modelKeyOf(row) {
  return row.model ?? "unknown";
}

export function clampMinutes(raw) {
  const n = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return 60;
  return Math.min(120, Math.max(5, n));
}

export function bucketSecondsFor(minutes) {
  return minutes <= 15 ? 15 : 60;
}

export function bucketStartMs(atMs, bucketMs) {
  return Math.floor(atMs / bucketMs) * bucketMs;
}

function buildBucketStarts(windowStartMs, nowMs, bucketMs) {
  const starts = [];
  const first = bucketStartMs(windowStartMs, bucketMs);
  for (let t = first; t <= nowMs; t += bucketMs) starts.push(t);
  if (!starts.length) starts.push(first);
  return starts;
}

function emptyModelAcc() {
  return {
    outTokens: 0,
    genMs: 0,
    contextTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    requests: 0,
    errors: 0,
    providers: [],
    tpsValues: [],
    ttftValues: [],
    routerValues: [],
    totalValues: [],
    waitMsTotal: 0,
    retried: 0,
    costSum: 0,
    costPriced: 0,
    lastAtMs: null,
    buckets: new Map(),
  };
}

function addToModelAcc(acc, row, bucketMs, bucketMinutes, cost = undefined, costReady = false) {
  const key = modelKeyOf(row);
  let m = acc.get(key);
  if (!m) {
    m = emptyModelAcc();
    acc.set(key, m);
  }
  if (row.provider !== null && row.provider !== undefined) m.providers.push(row.provider);
  if (!isOk(row)) {
    m.errors++;
  } else {
    m.requests++;
    m.outTokens += row.outTokens || 0;
    m.genMs += row.genMs || 0;
    m.contextTokens += row.contextTokens || 0;
    m.cacheReadTokens += row.cacheReadTokens || 0;
    m.cacheWriteTokens += row.cacheWriteTokens || 0;
    if (Number.isFinite(row.tps) && row.tps !== null) m.tpsValues.push(row.tps);
    if (Number.isFinite(row.ttftMs)) m.ttftValues.push(row.ttftMs);
    if (Number.isFinite(row.routerMs)) m.routerValues.push(row.routerMs);
    if (Number.isFinite(row.totalMs)) m.totalValues.push(row.totalMs);
    m.waitMsTotal += row.waitMs || 0;
    if ((row.attempts || 1) > 1) m.retried++;
    const c = costReady ? cost : rowCost(row);
    if (c !== null) {
      m.costSum += c;
      m.costPriced++;
    }
  }
  if (Number.isFinite(row.at) && (m.lastAtMs === null || row.at > m.lastAtMs)) m.lastAtMs = row.at;

  const bStart = bucketStartMs(row.at, bucketMs);
  let b = m.buckets.get(bStart);
  if (!b) {
    b = { outTokens: 0, genMs: 0, contextTokens: 0, requests: 0, errors: 0 };
    m.buckets.set(bStart, b);
  }
  if (!isOk(row)) {
    b.errors++;
  } else {
    b.requests++;
    b.outTokens += row.outTokens || 0;
    b.genMs += row.genMs || 0;
    b.contextTokens += row.contextTokens || 0;
  }
  void bucketMinutes;
  return m;
}

function emptyAccountAcc() {
  return {
    outTokens: 0,
    genMs: 0,
    contextTokens: 0,
    cacheReadTokens: 0,
    requests: 0,
    errors: 0,
    providers: [],
    tpsValues: [],
    ttftValues: [],
    costSum: 0,
    costPriced: 0,
    lastAtMs: null,
  };
}

function addToAccountAcc(acc, row, cost = undefined, costReady = false) {
  if (!isOk(row)) {
    acc.errors++;
  } else {
    acc.requests++;
    acc.outTokens += row.outTokens || 0;
    acc.genMs += row.genMs || 0;
    acc.contextTokens += row.contextTokens || 0;
    acc.cacheReadTokens += row.cacheReadTokens || 0;
    if (Number.isFinite(row.tps) && row.tps !== null) acc.tpsValues.push(row.tps);
    if (Number.isFinite(row.ttftMs)) acc.ttftValues.push(row.ttftMs);
    const c = costReady ? cost : rowCost(row);
    if (c !== null) {
      acc.costSum += c;
      acc.costPriced++;
    }
  }
  if (row.provider !== null && row.provider !== undefined) acc.providers.push(row.provider);
  if (Number.isFinite(row.at) && (acc.lastAtMs === null || row.at > acc.lastAtMs)) acc.lastAtMs = row.at;
}

export function flattenSessionTimings(sessions) {
  const rows = [];
  for (const s of sessions || []) {
    for (const t of s.timings || []) {
      if (!t) continue;
      rows.push({
        ...t,
        provider: t.provider ?? s.provider ?? null,
        connectionId: t.connectionId ?? s.connectionId ?? null,
        sessionId: t.sessionId ?? s.id,
        cacheReadTokens: t.cacheReadTokens ?? 0,
      });
    }
  }
  return rows;
}

export function selectWindowRows({ windowStartMs, connectionId = null, sessionsAll = null, ringRows = null }) {
  let rows;
  if (ringRows) {
    rows = ringRows;
  } else {
    rows = getLiveTimings(windowStartMs, { connectionId: connectionId || undefined });
  }
  if (rows && rows.length) return rows;
  const sessions = sessionsAll || listSessions({ includeInactive: true });
  const flat = flattenSessionTimings(sessions).filter((r) => Number.isFinite(r.at) && r.at >= windowStartMs);
  if (connectionId) return flat.filter((r) => r.connectionId === connectionId);
  return flat;
}

export function aggregateLiveUsage({
  minutes: rawMinutes = 60,
  connectionId = null,
  nowMs = Date.now(),
  windowRows = null,
  allWindowRows = null,
  sessionsListed = null,
  connectionsById = null,
  routerHealth = null,
} = {}) {
  const minutes = clampMinutes(rawMinutes);
  const bucketSeconds = bucketSecondsFor(minutes);
  const bucketMs = bucketSeconds * 1000;
  const bucketMinutes = bucketSeconds / 60;
  const windowStartMs = nowMs - minutes * 60000;

  const sessionsAll = sessionsListed || listSessions({ includeInactive: true });
  const sessionsActive = sessionsAll.filter((s) => s.status === "running" || s.status === "idle");

  let rowsFiltered = windowRows;
  let rowsAll = allWindowRows;
  if (!rowsFiltered) {
    rowsAll = selectWindowRows({ windowStartMs, connectionId: null, sessionsAll });
    rowsFiltered = connectionId ? rowsAll.filter((r) => r.connectionId === connectionId) : rowsAll;
  } else if (!rowsAll) {
    rowsAll = rowsFiltered;
  }

  const ringOldestMs = getLiveRingOldestAt();
  const dataSinceMs = ringOldestMs ?? (rowsAll.length ? Math.min(...rowsAll.map((r) => r.at)) : null);
  const coveredStartMs = ringOldestMs !== null && ringOldestMs > windowStartMs ? ringOldestMs : windowStartMs;
  const windowSeconds = Math.max(1, (nowMs - coveredStartMs) / 1000);

  const bucketStarts = buildBucketStarts(windowStartMs, nowMs, bucketMs);

  const pricingCache = new Map();
  const costByRow = new Map();
  for (const row of rowsAll) {
    costByRow.set(row, isOk(row) ? rowCost(row, pricingCache) : null);
  }

  const modelAcc = new Map();
  for (const row of rowsFiltered) addToModelAcc(modelAcc, row, bucketMs, bucketMinutes, costByRow.get(row), true);

  const accountAcc = new Map();
  for (const row of rowsAll) {
    const cid = row.connectionId ?? null;
    if (!cid) continue;
    let a = accountAcc.get(cid);
    if (!a) {
      a = emptyAccountAcc();
      accountAcc.set(cid, a);
    }
    addToAccountAcc(a, row, costByRow.get(row), true);
  }

  let totalOutTokens = 0;
  let costWindowSum = 0;
  let costPricedRows = 0;
  for (const row of rowsFiltered) {
    if (!isOk(row)) continue;
    totalOutTokens += row.outTokens || 0;
    const c = costByRow.get(row);
    if (c !== null && c !== undefined) {
      costWindowSum += c;
      costPricedRows++;
    }
  }
  const costWindowEst = costPricedRows > 0 ? costWindowSum : null;

  const seriesAcc = new Map(
    bucketStarts.map((t) => [
      t,
      {
        outSum: 0,
        genSum: 0,
        ctxSum: 0,
        reqCount: 0,
        errCount: 0,
        perModelRaw: new Map(),
      },
    ]),
  );
  for (const row of rowsFiltered) {
    const bStart = bucketStartMs(row.at, bucketMs);
    const bucket = seriesAcc.get(bStart);
    if (!bucket) continue;
    const key = modelKeyOf(row);
    let pm = bucket.perModelRaw.get(key);
    if (!pm) {
      pm = { outTokens: 0, genMs: 0, contextTokens: 0, requests: 0, errors: 0 };
      bucket.perModelRaw.set(key, pm);
    }
    if (!isOk(row)) {
      bucket.errCount++;
      pm.errors++;
    } else {
      bucket.reqCount++;
      bucket.outSum += row.outTokens || 0;
      bucket.genSum += row.genMs || 0;
      bucket.ctxSum += row.contextTokens || 0;
      pm.requests++;
      pm.outTokens += row.outTokens || 0;
      pm.genMs += row.genMs || 0;
      pm.contextTokens += row.contextTokens || 0;
    }
  }

  const byModelList = [...modelAcc.entries()].map(([model, m]) => {
    const outTokS = windowSeconds > 0 ? m.outTokens / windowSeconds : 0;
    const spark = bucketStarts.map((t) => {
      const b = m.buckets.get(t);
      if (!b) return 0;
      return bucketSeconds > 0 ? b.outTokens / bucketSeconds : 0;
    });
    return {
      model,
      provider: mode(m.providers),
      requests: m.requests,
      errors: m.errors,
      errorRate: m.requests + m.errors > 0 ? m.errors / (m.requests + m.errors) : 0,
      outTokS,
      medianTps: median(m.tpsValues),
      inTokMin: m.contextTokens / minutes,
      outTokMin: m.outTokens / minutes,
      reqMin: m.requests / minutes,
      ttftP50Ms: percentile(m.ttftValues, 0.5),
      routerP50Ms: percentile(m.routerValues, 0.5),
      totalP90Ms: percentile(m.totalValues, 0.9),
      waitMsTotal: m.waitMsTotal,
      retried: m.retried,
      cacheHitRate: m.contextTokens > 0 ? m.cacheReadTokens / m.contextTokens : null,
      costEst: m.costPriced > 0 ? m.costSum : null,
      lastAt: iso(m.lastAtMs),
      shareOutPct: totalOutTokens > 0 ? (m.outTokens / totalOutTokens) * 100 : 0,
      sessions: 0,
      inFlight: 0,
      spark,
      _outTokens: m.outTokens,
    };
  });
  byModelList.sort((a, b) => b.outTokS - a.outTokS || b._outTokens - a._outTokens);

  for (const s of sessionsActive) {
    const entry = byModelList.find((e) => e.model === (s.model ?? "unknown"));
    if (entry && modelAcc.has(s.model ?? "unknown")) {
      entry.sessions++;
      entry.inFlight += s.inFlight || 0;
    }
  }

  const topKeys = byModelList.slice(0, TOP_MODELS).map((e) => e.model);
  const modelKeysAll = byModelList.map((e) => e.model);
  const hasOther = modelKeysAll.length > TOP_MODELS;
  const models = hasOther ? [...topKeys, OTHER_KEY] : topKeys;
  const topSet = new Set(topKeys);

  const series = bucketStarts.map((t) => {
    const bucket = seriesAcc.get(t);
    const outSum = bucket ? bucket.outSum : 0;
    const genSum = bucket ? bucket.genSum : 0;
    const ctxSum = bucket ? bucket.ctxSum : 0;
    const reqCount = bucket ? bucket.reqCount : 0;
    const errCount = bucket ? bucket.errCount : 0;
    const modelsObj = {};
    for (const k of models) {
      let pm = null;
      if (k === OTHER_KEY) {
        pm = { outTokens: 0, genMs: 0, contextTokens: 0, requests: 0, errors: 0 };
        if (bucket) {
          for (const [modelKey, raw] of bucket.perModelRaw) {
            if (topSet.has(modelKey)) continue;
            pm.outTokens += raw.outTokens;
            pm.genMs += raw.genMs;
            pm.contextTokens += raw.contextTokens;
            pm.requests += raw.requests;
            pm.errors += raw.errors;
          }
        }
      } else {
        pm = bucket ? bucket.perModelRaw.get(k) : null;
      }
      modelsObj[k] = {
        outTokS: pm && bucketSeconds > 0 ? pm.outTokens / bucketSeconds : 0,
        inTokMin: pm ? pm.contextTokens / bucketMinutes : 0,
        reqMin: pm ? pm.requests / bucketMinutes : 0,
        errors: pm ? pm.errors : 0,
      };
    }
    void genSum;
    return {
      t: iso(t),
      outTokS: bucketSeconds > 0 ? outSum / bucketSeconds : 0,
      inTokMin: ctxSum / bucketMinutes,
      reqMin: reqCount / bucketMinutes,
      errors: errCount,
      models: modelsObj,
    };
  });

  const okRows = rowsFiltered.filter(isOk);
  const errRows = rowsFiltered.filter((r) => !isOk(r));

  const last60Start = nowMs - 60000;
  const prev60Start = nowMs - 120000;
  const last60 = okRows.filter((r) => r.at >= last60Start && r.at <= nowMs);
  const prev60 = okRows.filter((r) => r.at >= prev60Start && r.at < last60Start);
  const outTokS = tokS(last60, 60);
  const outTokSPrev = tokS(prev60, 60);
  const genTpsP50 = median(last60.map((r) => r.tps));
  const inTokMin = last60.reduce((a, r) => a + (r.contextTokens || 0), 0);
  const reqMin = last60.length;
  const reqMinPrev = prev60.length;

  const windowTotal = rowsFiltered.length;
  const errorsCount = errRows.length;

  let cacheReadSum = 0;
  let cacheWriteSum = 0;
  let contextSum = 0;
  for (const r of okRows) {
    cacheReadSum += r.cacheReadTokens || 0;
    cacheWriteSum += r.cacheWriteTokens || 0;
    contextSum += r.contextTokens || 0;
  }

  const runningSessions = sessionsActive.filter((s) => s.status === "running").length;
  const idleSessions = sessionsActive.filter((s) => s.status === "idle").length;
  const rewrites = sessionsActive.reduce((a, s) => a + (s.rewrites || 0), 0);

  const latencyGlobal = summarizeTimings(rowsFiltered);
  const latencyByModel = [...modelAcc.entries()].map(([model, m]) => ({
    model,
    count: m.requests,
    ttftP50: percentile(m.ttftValues, 0.5),
    ttftP90: percentile(m.ttftValues, 0.9),
    routerP50: percentile(m.routerValues, 0.5),
    routerP90: percentile(m.routerValues, 0.9),
    totalP50: percentile(m.totalValues, 0.5),
    totalP90: percentile(m.totalValues, 0.9),
    tpsP50: percentile(m.tpsValues, 0.5),
    waitTotal: m.waitMsTotal,
    retried: m.retried,
  }));
  latencyByModel.sort((a, b) => b.count - a.count);

  const errByProv = new Map();
  for (const r of rowsFiltered) {
    const p = r.provider ?? "unknown";
    let e = errByProv.get(p);
    if (!e) {
      e = { provider: p, count: 0, total: 0 };
      errByProv.set(p, e);
    }
    e.total++;
    if (!isOk(r)) e.count++;
  }
  const errorsByProvider = [...errByProv.values()]
    .map((e) => ({ provider: e.provider, count: e.count, total: e.total, rate: e.total > 0 ? e.count / e.total : 0 }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count);

  const accountIds = new Set([...accountAcc.keys()]);
  for (const s of sessionsActive) if (s.connectionId) accountIds.add(s.connectionId);
  const byAccount = [...accountIds].map((cid) => {
    const a = accountAcc.get(cid) || emptyAccountAcc();
    const listed = sessionsActive.filter((s) => s.connectionId === cid);
    const conn = connectionsById ? connectionsById.get(cid) : null;
    const fallbackName = conn ? conn.name || conn.email || String(cid).slice(0, 8) : String(cid).slice(0, 8);
    return {
      connectionId: cid,
      name: fallbackName,
      provider: mode(a.providers) || (listed[0]?.provider ?? null),
      requests: a.requests,
      errors: a.errors,
      outTokS: windowSeconds > 0 ? a.outTokens / windowSeconds : 0,
      medianTps: median(a.tpsValues),
      ttftP50Ms: percentile(a.ttftValues, 0.5),
      inTokMin: a.contextTokens / minutes,
      reqMin: a.requests / minutes,
      sessions: listed.length,
      runningSessions: listed.filter((s) => s.status === "running").length,
      inFlight: listed.reduce((sum, s) => sum + (s.inFlight || 0), 0),
      cacheHitRate: a.contextTokens > 0 ? a.cacheReadTokens / a.contextTokens : null,
      costEst: a.costPriced > 0 ? a.costSum : null,
      lastAt: iso(a.lastAtMs),
    };
  });
  byAccount.sort((a, b) => b.outTokS - a.outTokS);

  const sessionsPayload = [...sessionsActive]
    .sort((a, b) => {
      const rank = (s) => (s.status === "running" ? 0 : 1);
      return rank(a) - rank(b) || b.lastSeenAt - a.lastSeenAt;
    })
    .slice(0, 8)
    .map((s) => {
      const timings = s.timings || [];
      const last = timings.length ? timings[timings.length - 1] : null;
      return {
        id: s.id,
        clientTool: s.clientTool ?? null,
        apiKeyName: s.apiKeyName ?? null,
        model: s.model ?? null,
        provider: s.provider ?? null,
        connectionId: s.connectionId ?? null,
        effort: s.effort ?? null,
        status: s.status === "running" ? "running" : "idle",
        inFlight: s.inFlight || 0,
        lastSeenAt: iso(s.lastSeenAt),
        ageMs: Math.max(0, nowMs - (s.lastSeenAt || nowMs)),
        messages: s.messages || 0,
        rewrites: s.rewrites || 0,
        hasClientSessionId: !!s.clientSessionId,
        lastTiming: last
          ? {
              at: iso(last.at),
              ok: last.ok !== false,
              totalMs: last.totalMs ?? null,
              ttftMs: last.ttftMs ?? null,
              tps: last.tps ?? null,
              outTokens: last.outTokens || 0,
              contextTokens: last.contextTokens || 0,
            }
          : null,
        speed: summarizeTimings(timings),
      };
    });

  const drain = drainStatus();
  const health = routerHealth || getRouterHealth();

  const byModelOut = byModelList.map(({ _outTokens, ...rest }) => rest);

  return {
    generatedAt: iso(nowMs),
    windowMinutes: minutes,
    bucketSeconds,
    dataSince: iso(dataSinceMs),
    trackedOnly: true,
    summary: {
      runningSessions,
      idleSessions,
      inFlight: drain.inFlight,
      outTokS,
      outTokSPrev,
      outTokSDeltaPct: deltaPct(outTokS, outTokSPrev),
      genTpsP50,
      inTokMin,
      reqMin,
      reqMinPrev,
      reqMinDeltaPct: deltaPct(reqMin, reqMinPrev),
      errorsWindow: {
        count: errorsCount,
        total: windowTotal,
        rate: windowTotal > 0 ? errorsCount / windowTotal : 0,
      },
      errorsLastMin: errRows.filter((r) => r.at >= last60Start && r.at <= nowMs).length,
      cacheHitRate: contextSum > 0 ? cacheReadSum / contextSum : null,
      costPerMinEst: costWindowEst !== null ? costWindowEst / minutes : null,
      costWindowEst,
      ttftP50: percentile(okRows.map((r) => r.ttftMs), 0.5),
      ttftP90: percentile(okRows.map((r) => r.ttftMs), 0.9),
      rewrites,
    },
    series,
    models,
    byModel: byModelOut,
    byAccount,
    latency: {
      global: latencyGlobal,
      byModel: latencyByModel,
    },
    errorsByProvider,
    cache: {
      readTokens: cacheReadSum,
      writeTokens: cacheWriteSum,
      contextTokens: contextSum,
      hitRate: contextSum > 0 ? cacheReadSum / contextSum : null,
    },
    sessions: sessionsPayload,
    router: { ...health, lastWindow: summarizeTimings(rowsFiltered) },
    drain,
  };
}

export function buildLiveUsagePayload(options = {}) {
  return aggregateLiveUsage(options);
}

export { num as _num, percentile as _percentile, tokS as _tokS, OTHER_KEY };
