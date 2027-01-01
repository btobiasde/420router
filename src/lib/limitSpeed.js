// Speed of the real requests of a provider, for the Limits page.
//
// Medians and tenths, not averages and extremes: one answer that waited a minute
// or came out of a buffer in one piece would decide those alone.
import { readRequestSpeed } from "@/lib/db/repos/requestSpeedRepo.js";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
export const SPEED_RANGES = {
  "1h": { ms: HOUR_MS, bucketMs: 5 * MINUTE_MS },
  "24h": { ms: DAY_MS, bucketMs: HOUR_MS },
  "7d": { ms: 7 * DAY_MS, bucketMs: 6 * HOUR_MS },
};
// Too short an answer says nothing about the pace.
const MIN_TOKENS = 50;
const MIN_GEN_MS = 500;
const MIN_RECENT = 5;
const CACHE_MS = 30 * 1000;
const LOW = 0.1;
const HIGH = 0.9;

if (!global._limitSpeed) global._limitSpeed = new Map();
const cache = global._limitSpeed;

const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];

function spread(values) {
  if (!values.length) return null;
  const sorted = values.sort((a, b) => a - b);
  return { median: at(sorted, 0.5), low: at(sorted, LOW), high: at(sorted, HIGH) };
}

const paceOf = (row) => (row.outputTokens >= MIN_TOKENS && row.genMs >= MIN_GEN_MS ? row.outputTokens / (row.genMs / 1000) : null);

/** Requests, tokens per second and first token of a list of rows. */
export function speedOf(rows) {
  return {
    requests: rows.length,
    tps: spread(rows.map(paceOf).filter((pace) => pace !== null)),
    ttft: spread(rows.map((row) => row.ttftMs / 1000)),
    context: spread(rows.map((row) => row.contextTokens))?.median ?? null,
  };
}

// A week is read day by day so that running streams get their turn in between.
async function readRange(ms, now, provider) {
  const rows = [];
  for (let from = now - ms; from < now; from += DAY_MS) {
    rows.push(...await readRequestSpeed(from, Math.min(from + DAY_MS, now), provider));
    await new Promise((resolve) => setImmediate(resolve));
  }
  return rows;
}

async function cached(key, now, make) {
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.data;
  const data = make();
  cache.set(key, { at: now, data });
  data.catch(() => cache.delete(key));
  return data;
}

/** Speed of every provider: the last hour, or the last day when it was quiet. */
export function speedByProvider(now = Date.now()) {
  return cached("providers", now, async () => {
    const day = Map.groupBy(await readRange(DAY_MS, now, null), (row) => row.provider);
    const hourAgo = new Date(now - HOUR_MS).toISOString();
    return Object.fromEntries([...day].map(([provider, rows]) => {
      const recent = rows.filter((row) => row.timestamp >= hourAgo);
      const quiet = recent.length < MIN_RECENT;
      return [provider, { range: quiet ? "24h" : "1h", ...speedOf(quiet ? rows : recent) }];
    }));
  });
}

/**
 * One provider over time, split by model or account.
 * @param {(id: string) => string} nameOf - label of a group
 */
export function speedOverTime({ provider, range, by }, nameOf, now = Date.now()) {
  const { ms, bucketMs } = SPEED_RANGES[range];
  return cached(`${provider}|${range}|${by}`, now, async () => {
    const rows = await readRange(ms, now, provider);
    const groups = [...Map.groupBy(rows, (row) => (by === "account" ? row.connectionId : row.model))]
      .map(([id, list]) => ({ id, name: nameOf(id), list })).sort((a, b) => b.list.length - a.list.length);
    const firstBucket = Math.floor((now - ms) / bucketMs) * bucketMs;
    const points = [];
    for (let t = firstBucket; t <= now; t += bucketMs) points.push({ t: new Date(t).toISOString(), tps: {}, ttft: {} });
    for (const group of groups) {
      for (const [index, list] of Map.groupBy(group.list, (row) => Math.floor((Date.parse(row.timestamp) - firstBucket) / bucketMs))) {
        const { tps, ttft } = speedOf(list);
        if (!points[index]) continue;
        if (tps) points[index].tps[group.id] = tps.median;
        if (ttft) points[index].ttft[group.id] = ttft.median;
      }
    }
    return { total: speedOf(rows), groups: groups.map(({ id, name, list }) => ({ id, name, ...speedOf(list) })), points };
  });
}
