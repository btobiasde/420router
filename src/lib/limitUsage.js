// What uses up a provider: cost of the last 24 hours per model, with the efforts,
// the names it was asked for and the API keys.
//
// The effort is only in the raw rows. Reading a day at once blocks the event loop
// for about 0.4 s, so it is read hour by hour with a pause, and finished hours are kept.
import { getAdapter } from "@/lib/db/driver.js";

const HOUR_MS = 60 * 60 * 1000;
const HOURS = 24;
// Usage is written when an answer ends, a little after its timestamp.
const SETTLE_MS = 5 * 60 * 1000;
const SMALL_SHARE = 0.01;
const MAX_MODELS = 6;
const MAX_NAMES = 4;
// Usual price of cached input and of output against new input. Only for a rough
// split of what a request uses, and so what a lower effort can change at all.
const CACHED_WEIGHT = 0.05;
const OUTPUT_WEIGHT = 5;

if (!global._limitUsage) global._limitUsage = { hours: new Map(), running: null };
const state = global._limitUsage;

const iso = (ms) => new Date(ms).toISOString();

function readHour(db, fromMs, toMs) {
  return db.all(
    `SELECT provider, model, apiKey, json_extract(meta, '$.requestedModel') asked, json_extract(meta, '$.savings.effort') effort,
            COUNT(*) requests, SUM(COALESCE(cost, 0)) cost, SUM(COALESCE(promptTokens, 0)) input, SUM(COALESCE(completionTokens, 0)) output,
            SUM(COALESCE(json_extract(tokens, '$.cached_tokens'), json_extract(tokens, '$.cache_read_input_tokens'), 0)) cached
       FROM usageHistory INDEXED BY idx_uh_ts WHERE timestamp >= ? AND timestamp < ?
      GROUP BY provider, model, apiKey, asked, effort`,
    [iso(fromMs), iso(toMs)]
  );
}

async function readDay(now) {
  const db = await getAdapter();
  const last = Math.floor(now / HOUR_MS) * HOUR_MS;
  const rows = [];
  for (const key of state.hours.keys()) if (key < last - HOURS * HOUR_MS) state.hours.delete(key);
  for (let from = last - (HOURS - 1) * HOUR_MS; from <= last; from += HOUR_MS) {
    let hour = state.hours.get(from);
    if (!hour) {
      hour = readHour(db, from, from + HOUR_MS);
      if (from + HOUR_MS + SETTLE_MS < now) state.hours.set(from, hour);
      await new Promise((resolve) => setImmediate(resolve));
    }
    rows.push(...hour);
  }
  return rows;
}

const add = (map, key, weight) => map.set(key, (map.get(key) || 0) + weight);
const shares = (map, total) => [...map].map(([name, weight]) => ({ name, share: total > 0 ? weight / total : 0 }))
  .filter((entry) => entry.share >= SMALL_SHARE).sort((a, b) => b.share - a.share).slice(0, MAX_NAMES);

function outputShare(rows) {
  const sum = (field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);
  const cached = sum("cached"), output = sum("output") * OUTPUT_WEIGHT;
  const all = Math.max(0, sum("input") - cached) + cached * CACHED_WEIGHT + output;
  return all > 0 ? output / all : 0;
}

/** @param {Map<string, string>} keyNames - API key secret to its name */
export function summarize(rows, keyNames) {
  const providers = {};
  for (const [provider, list] of Map.groupBy(rows, (row) => row.provider || "unknown")) {
    // Without prices every row costs nothing, then the tokens decide.
    const priced = list.some((row) => row.cost > 0);
    const weigh = (row) => Number(priced ? row.cost : row.input + row.output) || 0;
    const total = list.reduce((sum, row) => sum + weigh(row), 0);
    const models = [...Map.groupBy(list, (row) => row.model || "unknown")].map(([model, used]) => {
      const efforts = new Map(), via = new Map(), keys = new Map();
      let weight = 0, requests = 0;
      for (const row of used) {
        const w = weigh(row);
        weight += w;
        requests += row.requests;
        if (row.effort) add(efforts, row.effort, w);
        if (row.asked) add(via, row.asked, w);
        add(keys, keyNames.get(row.apiKey) || "Unknown key", w);
      }
      return { model, share: total > 0 ? weight / total : 0, requests, efforts: shares(efforts, weight), via: shares(via, weight), keys: shares(keys, weight), context: requests > 0 ? used.reduce((sum, row) => sum + (row.input || 0), 0) / requests : 0, outputShare: outputShare(used) };
    }).sort((a, b) => b.share - a.share || b.requests - a.requests);
    const shown = models.filter((entry) => entry.share >= SMALL_SHARE).slice(0, MAX_MODELS);
    providers[provider] = { requests: list.reduce((sum, row) => sum + row.requests, 0), models: shown, otherModels: models.length - shown.length };
  }
  return providers;
}

export async function getLimitUsage(keyNames, now = Date.now()) {
  state.running ??= readDay(now).finally(() => { state.running = null; });
  return summarize(await state.running, keyNames);
}
