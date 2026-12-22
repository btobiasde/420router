// Probe data access: keeps the 7-day window in memory and hands it to
// aggregate.js. Reading a full week (about 20k rows) in one synchronous query
// stalls every running stream, so the first load is split by day and later
// loads only fetch what is new.

import { ensureProbeStore } from "./store.js";
import { aggregateProbes } from "./aggregate.js";
import { PROBE_PROMPT_VERSION } from "./runner.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
// Rows are inserted when a probe ends but carry its start time, and during a
// deploy two containers write. The newest stretch is therefore read again.
const OVERLAP_MS = 10 * 60 * 1000;

const cache = (globalThis.__probeWindow ??= { rows: [], loading: null });

const yieldToEventLoop = () => new Promise((resolve) => setImmediate(resolve));

async function refresh(nowMs) {
  const store = await ensureProbeStore();
  const windowStart = nowMs - WEEK_MS;
  const newest = cache.rows.length ? cache.rows[cache.rows.length - 1].at : null;
  const from = newest === null ? windowStart : Math.max(windowStart, newest - OVERLAP_MS);
  const rows = cache.rows.filter((r) => r.at >= windowStart && r.at < from);
  for (let start = from; start <= nowMs; start += DAY_MS) {
    const isLast = start + DAY_MS > nowMs;
    const chunk = store.recent({
      sinceIso: new Date(start).toISOString(),
      untilIso: isLast ? null : new Date(start + DAY_MS).toISOString(),
      promptVersion: PROBE_PROMPT_VERSION,
    });
    for (const row of chunk) rows.push({ ...row, at: Date.parse(row.timestamp) });
    if (!isLast) await yieldToEventLoop();
  }
  cache.rows = rows;
  return rows;
}

function loadWindow(nowMs) {
  cache.loading ??= refresh(nowMs).finally(() => { cache.loading = null; });
  return cache.loading;
}

export async function getProbes({ connectionId = null, nowMs = Date.now() } = {}) {
  const rows = await loadWindow(nowMs);
  return aggregateProbes(connectionId ? rows.filter((r) => r.connectionId === connectionId) : rows, { nowMs });
}
