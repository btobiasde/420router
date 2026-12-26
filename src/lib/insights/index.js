// Insights data access. Reads usage grouped by the usage rollup, resolves
// prices through the pricing repo (so user price overrides apply) and hands the
// math to compute.js. Results are cached briefly.

import { getAdapter } from "@/lib/db/driver.js";
import { parseJson } from "@/lib/db/helpers/jsonCol.js";
import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { getUserPricing } from "@/lib/db/repos/pricingRepo.js";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo.js";
import { getModelAliases } from "@/lib/db/repos/aliasRepo.js";
import { PROVIDER_PRICING, getPricingForModel as builtinPricing, assumedOneHourWrites } from "open-sse/providers/pricing.js";
import { aggregateInsights } from "./compute.js";

export const INSIGHT_PERIODS = {
  "24h": { ms: 24 * 3600 * 1000, bucket: "hour" },
  "7d": { ms: 7 * 864e5, bucket: "day" },
  "30d": { ms: 30 * 864e5, bucket: "day" },
  "60d": { ms: 60 * 864e5, bucket: "day" },
};
export const DEFAULT_PERIOD = "7d";
const CACHE_TTL_MS = 60 * 1000;

const cache = (globalThis.__insightsCache ??= new Map());

// Same resolution order as usageRepo.calculateCost -> pricingRepo.getPricingForModel:
// a user override for provider/model first, then the built-in table.
function priceResolver(userPricing) {
  return (provider, model) => {
    const override = provider ? userPricing?.[provider]?.[model] : null;
    if (override && typeof override === "object") return override;
    const pricing = builtinPricing(provider, model);
    // The rollup has no 5m/1h split of cache writes. The router writes 1h entries on
    // Anthropic, which cost twice the input price.
    if (!pricing || !assumedOneHourWrites(provider, 1)) return pricing;
    return { ...pricing, cache_creation: pricing.cache_creation_1h || pricing.input * 2 };
  };
}

// Length of the ISO prefix that identifies a series bucket.
const BUCKET_PREFIX = { hour: 13, day: 10 };
// The rollup key up to the minute (10-minute buckets).
const ROLLUP_PREFIX = 16;

// Providers with time-of-day prices keep the 10-minute resolution, so every
// group is priced with the rate of its own time. All others stay coarse.
function peakProviders(userPricing) {
  return [...new Set([PROVIDER_PRICING, userPricing || {}].flatMap((table) =>
    Object.entries(table).filter(([, models]) => Object.values(models || {}).some((p) => p?.peak)).map(([provider]) => provider)))];
}

function readRows(db, sinceIso, filter, bucket, timed) {
  const usage = usageSource(db, sinceIso);
  const where = [];
  const params = [...timed, ...usage.params];
  for (const column of ["provider", "connectionId", "model"]) {
    if (filter[column]) { where.push(`${column} = ?`); params.push(filter[column]); }
  }
  const rows = db.all(
    `SELECT substr(bucket, 1, CASE WHEN provider IN (${timed.map(() => "?").join(",")}) THEN ${ROLLUP_PREFIX} ELSE ${BUCKET_PREFIX[bucket]} END) AS timestamp, provider, model, endpoint,
            requestedModel, routedModel, rule, savers,
            CASE WHEN speed = 'fast' THEN 'fast' ELSE '' END AS speed, COALESCE(contextFloor, 0) AS contextFloor, MAX(lastAt) AS lastAt,
            SUM(requests) AS requests, SUM(uncachedTokens) AS uncached, SUM(cachedTokens) AS cacheRead,
            SUM(cacheWriteTokens) AS cacheWrite, SUM(completionTokens) AS output,
            SUM(rtkTokens) AS rtkTokens, SUM(headroomTokens) AS headroomTokens
       FROM ${usage.sql} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10`,
    params,
  );
  return rows.map((r) => ({
    timestamp: r.timestamp,
    at: r.timestamp.length === ROLLUP_PREFIX ? Date.parse(`${r.timestamp}:00.000Z`) : null,
    lastAt: r.lastAt,
    provider: r.provider,
    model: r.model,
    endpoint: r.endpoint,
    speed: r.speed,
    contextFloor: r.contextFloor,
    requests: r.requests,
    buckets: { uncached: r.uncached, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite, output: r.output },
    meta: {
      requestedModel: r.requestedModel,
      routedModel: r.routedModel,
      savings: {
        rule: r.rule,
        savers: parseJson(r.savers, []),
        rtkTokensEst: r.rtkTokens,
        headroomTokensSaved: r.headroomTokens,
      },
    },
  }));
}

/**
 * @param {object} q { period, provider, connectionId, model }
 */
export async function getInsights(q = {}) {
  const period = INSIGHT_PERIODS[q.period] ? q.period : DEFAULT_PERIOD;
  const filter = {
    provider: q.provider || null,
    connectionId: q.connectionId || null,
    model: q.model || null,
  };
  const key = JSON.stringify({ period, ...filter });
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const { ms, bucket } = INSIGHT_PERIODS[period];
  const since = new Date(Date.now() - ms).toISOString();
  const db = await getAdapter();
  const [userPricing, connections] = await Promise.all([
    getUserPricing().catch(() => ({})),
    getProviderConnections().catch(() => []),
  ]);

  const rows = readRows(db, since, filter, bucket, peakProviders(userPricing));
  const agg = aggregateInsights(rows, priceResolver(userPricing), { bucket });

  const names = Object.fromEntries(connections.map((c) => [c.id, c.name || c.email || c.id.slice(0, 8)]));
  const value = {
    period,
    bucket,
    since,
    generatedAt: new Date().toISOString(),
    rowCount: agg.totals.requests,
    ...agg,
    accounts: summarizeAccounts(connections),
    accountNames: names,
  };

  cache.set(key, { at: Date.now(), value });
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  return value;
}

/** Drop cached results, e.g. after a rule change. */
export function invalidateInsights() {
  cache.clear();
}

// Rate-limit view: one row per account, one cell per model lock. Only public
// metadata leaves this function - never tokens, keys or raw provider data.
function summarizeAccounts(connections) {
  const now = Date.now();
  // rowToConn spreads the connection's JSON `data` onto the object, so the
  // per-model locks (modelLock_<model>) and rate-limit fields are top-level.
  return connections.map((c) => {
    const locks = [];
    for (const [k, v] of Object.entries(c)) {
      if (!k.startsWith("modelLock_") || !v) continue;
      const until = new Date(v).getTime();
      if (Number.isFinite(until)) locks.push({ model: k.slice("modelLock_".length), until: new Date(until).toISOString(), active: until > now });
    }
    const limitedUntil = c.rateLimitedUntil ? new Date(c.rateLimitedUntil).getTime() : null;
    return {
      id: c.id,
      provider: c.provider,
      name: c.name || c.email || c.id.slice(0, 8),
      isActive: !!c.isActive,
      priority: c.priority ?? null,
      testStatus: c.testStatus || null,
      errorCode: c.errorCode ?? null,
      rateLimitedUntil: limitedUntil && Number.isFinite(limitedUntil) ? new Date(limitedUntil).toISOString() : null,
      rateLimited: !!(limitedUntil && limitedUntil > now),
      locks: locks.sort((a, b) => a.model.localeCompare(b.model)),
    };
  });
}

/** Rewrite rules as stored, normalized to { from, to }. */
export async function listRules() {
  const all = await getModelAliases();
  return Object.entries(all || {})
    .map(([from, to]) => ({ from, to: typeof to === "string" ? to : to?.provider && to?.model ? `${to.provider}/${to.model}` : null }))
    .filter((r) => r.to)
    .sort((a, b) => a.from.localeCompare(b.from));
}
