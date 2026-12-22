// Process health of the router itself: event-loop lag, CPU and memory.
// Shown next to per-request timings, so "it is slow" can be pinned on the
// router or ruled out. Sampling is cheap (one histogram, one timer) and starts
// on first use.

import { monitorEventLoopDelay } from "node:perf_hooks";

const SAMPLE_MS = 10 * 1000;
const WINDOW_MS = 60 * 1000;
const LOOP_RESOLUTION_MS = 20;

const h = (globalThis.__routerHealth ??= {
  started: false,
  startedAt: Date.now(),
  loop: null,
  windowStartedAt: Date.now(),
  lastWindow: null,
  cpu: null,
  cpuAt: 0,
  cpuPct: null,
  cpuHistory: [],
  timer: null,
});

function ms(ns) {
  return Number.isFinite(ns) ? Math.round((ns / 1e6) * 10) / 10 : null;
}

function rollWindow(now) {
  if (!h.loop) return;
  h.lastWindow = {
    p50: ms(h.loop.percentile(50)),
    p99: ms(h.loop.percentile(99)),
    max: ms(h.loop.max),
    at: now,
  };
  h.loop.reset();
  h.windowStartedAt = now;
}

function sample() {
  const now = Date.now();
  const usage = process.cpuUsage();
  if (h.cpu) {
    const elapsedUs = (now - h.cpuAt) * 1000;
    const usedUs = (usage.user - h.cpu.user) + (usage.system - h.cpu.system);
    h.cpuPct = elapsedUs > 0 ? Math.round((usedUs / elapsedUs) * 1000) / 10 : null;
    h.cpuHistory.push(h.cpuPct);
    if (h.cpuHistory.length > WINDOW_MS / SAMPLE_MS) h.cpuHistory.shift();
  }
  h.cpu = usage;
  h.cpuAt = now;
  if (now - h.windowStartedAt >= WINDOW_MS) rollWindow(now);
}

export function startRouterHealth() {
  if (h.started) return;
  h.started = true;
  try {
    h.loop = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
    h.loop.enable();
  } catch {
    h.loop = null;
  }
  sample();
  h.timer = setInterval(sample, SAMPLE_MS);
  h.timer.unref?.();
}

export function getRouterHealth() {
  startRouterHealth();
  const mem = process.memoryUsage();
  const current = h.loop
    ? { p50: ms(h.loop.percentile(50)), p99: ms(h.loop.percentile(99)), max: ms(h.loop.max) }
    : null;
  const loop = h.lastWindow || current;
  const cpuAvg = h.cpuHistory.length
    ? Math.round((h.cpuHistory.reduce((a, b) => a + b, 0) / h.cpuHistory.length) * 10) / 10
    : h.cpuPct;
  return {
    uptimeS: Math.round(process.uptime()),
    rssMb: Math.round(mem.rss / 1048576),
    heapMb: Math.round(mem.heapUsed / 1048576),
    cpuPct: h.cpuPct,
    cpuPctAvg1m: cpuAvg,
    loopLagP50Ms: loop?.p50 ?? null,
    loopLagP99Ms: loop?.p99 ?? null,
    loopLagMaxMs: loop?.max ?? null,
  };
}
