// Probe data access: keeps the 7-day window in memory and hands it to
// aggregate.js. Reading a full week (about 20k rows) in one synchronous query
// stalls every running stream, so the first load is split by day and later
// loads only fetch what is new.

import { ensureProbeStore } from "./store.js";
import { aggregateProbes } from "./aggregate.js";
import { ensureTaskStore } from "./tasks.js";
import { describeTask, ProbeError } from "./service.js";
import { loadDisplayNames } from "@/lib/overview/names.js";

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

// Only rows of an existing task and its current revision are charted.
export async function getProbes({ taskId = null, connectionId = null, nowMs = Date.now() } = {}) {
  const store = await ensureTaskStore();
  const names = await loadDisplayNames();
  let tasks = store.list();
  if (taskId) {
    tasks = tasks.filter((t) => t.id === taskId);
    if (!tasks.length) throw new ProbeError("Probe task not found", 404);
  }
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const rows = (await loadWindow(nowMs)).filter((r) =>
    byId.get(r.taskId)?.revision === r.promptVersion && (!connectionId || r.connectionId === connectionId));
  return {
    ...aggregateProbes(rows, { nowMs, taskNames: new Map(tasks.map((t) => [t.id, t.name])) }),
    tasks: tasks.map((t) => describeTask(t, names.connections, names)),
  };
}
