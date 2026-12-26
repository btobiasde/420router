// Probe runner: a short tick starts the tasks that are due. Every account of a
// task gets the task's prompt, and the time to the first output token and the
// output tokens per second are stored.

import os from "node:os";
import { randomUUID } from "node:crypto";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy.js";
import { acquireAgentSlot } from "@/sse/services/agentSlots.js";
import { parseSuffix } from "open-sse/translator/concerns/thinkingUnified.js";
import { getRouterHealth } from "open-sse/services/routerHealth.js";
import { ensureProbeStore } from "./store.js";
import { ensureTaskStore } from "./tasks.js";
import { baseUrlOf, isDirectConnection, modelFor, probeTargets } from "./targets.js";
import { isBusyBody, markBusy, markError, measureStream } from "./measure.js";
import { clearPlanBackoff, isPlanBackedOff, notePlanEnded } from "./planBackoff.js";
import { MAX_CONCURRENT_TASK_RUNS } from "./constants.js";

export const PROBE_TICK_MS = 5 * 1000;
const PROBE_START_DELAY_MS = 40 * 1000;
const PROBE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PROBE_PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;
const PROBE_LEASE_MARGIN_MS = 30 * 1000;
const PROBE_IN_FLIGHT_HEADER = "X-Wait-For-Slot";

const g = (globalThis.__probeTaskRunner ??= {
  timer: null,
  first: null,
  started: false,
  running: new Map(),
  lastRunAt: null,
  lastError: null,
  pruneAt: 0,
});

async function fetchFor(connection, url, options) {
  const psd = connection.providerSpecificData || {};
  const proxy = await resolveConnectionProxyConfig(psd);
  const legacy = connection.connectionProxyEnabled && connection.connectionProxyUrl;
  const proxyOptions = {
    connectionProxyEnabled: !!(proxy.connectionProxyEnabled || legacy),
    connectionProxyUrl: proxy.connectionProxyUrl || (legacy ? connection.connectionProxyUrl : ""),
    connectionNoProxy: proxy.connectionNoProxy || connection.connectionNoProxy || "",
    vercelRelayUrl: proxy.vercelRelayUrl || "",
    strictProxy: proxy.strictProxy === true,
  };
  if (proxyOptions.connectionProxyEnabled || proxyOptions.vercelRelayUrl || proxyOptions.strictProxy) {
    const { proxyAwareFetch } = await import("open-sse/utils/proxyFetch.js");
    return proxyAwareFetch(url, options, proxyOptions);
  }
  return fetch(url, options);
}

function emptyRow(task, connection, model, startedAt) {
  return {
    id: randomUUID(),
    timestamp: new Date(startedAt).toISOString(),
    taskId: task.id,
    connectionId: connection.id,
    accountName: connection.name || connection.email || connection.id.slice(0, 8),
    model,
    promptVersion: task.revision,
    ok: false,
    ttftMs: null, genMs: null, totalMs: null,
    outputTokens: null, reasoningTokens: null, tps: null,
    status: "error", error: null,
  };
}

async function probeDirect(row, { task, connection, model, signal }) {
  const startedAt = Date.now();
  const res = await fetchFor(connection, `${baseUrlOf(connection)}/chat/completions`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${connection.apiKey}`,
      [PROBE_IN_FLIGHT_HEADER]: "false",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: task.prompt }],
      max_tokens: task.maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    row.totalMs = Date.now() - startedAt;
    // All agent slots are in use by our own traffic; not a provider failure.
    if (isBusyBody(res.status, text)) return markBusy(row);
    notePlanEnded(connection, res.status, text);
    return markError(row, `HTTP ${res.status}${text ? ` ${text.slice(0, 200)}` : ""}`);
  }
  const measured = await measureStream(row, res.body.getReader(), startedAt);
  if (measured.ok) clearPlanBackoff(connection.id);
  return measured;
}

export async function probeOne(task, connection) {
  const model = modelFor(task, connection);
  const startedAt = Date.now();
  const row = emptyRow(task, connection, model || "", startedAt);
  if (!model) return markError(row, "No model set for this account");

  const controller = new AbortController();
  const timeoutMs = task.timeoutSec * 1000;
  let timer = null;
  let slot = null;
  try {
    slot = await acquireAgentSlot({ providerId: task.provider, modelId: parseSuffix(model).cleanModel, waitMs: 0 });
    if (slot.blocked) return markBusy(row);
    const timedOut = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("timeout"));
        controller.abort();
      }, timeoutMs);
    });
    const attempt = async () => {
      const input = { task, connection, model, signal: controller.signal };
      // A copy, so a late attempt cannot change a row that is already stored.
      if (isDirectConnection(connection)) return probeDirect({ ...row }, input);
      const { probeViaEngine } = await import("./engine.js");
      return probeViaEngine({ ...row }, input);
    };
    return await Promise.race([attempt(), timedOut]);
  } catch (error) {
    row.totalMs = Date.now() - startedAt;
    return markError(row, controller.signal.aborted ? `Timeout after ${timeoutMs} ms` : (error?.message || String(error)));
  } finally {
    clearTimeout(timer);
    slot?.release?.();
  }
}

async function execute(task, automatic) {
  const connections = await getProviderConnections({ provider: task.provider });
  // A skipped account gets no row: nothing was measured.
  const targets = probeTargets(task, connections).filter((c) => !automatic || !isPlanBackedOff(c));
  const rows = await Promise.all(targets.map((connection) => probeOne(task, connection)));
  const store = await ensureProbeStore();
  // Deleted while it ran: its rows would be orphans.
  if (!(await ensureTaskStore()).get(task.id)) return [];
  for (const row of rows) store.insert(row);
  return rows;
}

// Starts a run unless the task already runs here or another container claimed
// it first. Returns the promise of its rows, or null.
export function startTaskRun(taskStore, task, nowMs = Date.now(), { automatic = false } = {}) {
  if (g.running.has(task.id)) return null;
  const at = new Date(nowMs).toISOString();
  const leaseUntil = new Date(nowMs + task.timeoutSec * 1000 + PROBE_LEASE_MARGIN_MS).toISOString();
  if (!taskStore.claim(task.id, task.lastRunAt, at, leaseUntil)) return null;
  const run = execute(task, automatic).then((rows) => {
    g.lastRunAt = at;
    g.lastError = null;
    return rows;
  }).catch((error) => {
    g.lastError = error?.message || String(error);
    throw error;
  }).finally(() => {
    g.running.delete(task.id);
    taskStore.release(task.id, leaseUntil);
  });
  g.running.set(task.id, run);
  return run;
}

export function isDue(task, nowMs) {
  const last = Date.parse(task.lastRunAt || "");
  // Half a tick early, so the average gap stays at the interval.
  return !Number.isFinite(last) || nowMs - last >= task.intervalSec * 1000 - PROBE_TICK_MS / 2;
}

export async function tickProbes(nowMs = Date.now()) {
  if (nowMs - g.pruneAt > PROBE_PRUNE_EVERY_MS) {
    g.pruneAt = nowMs;
    (await ensureProbeStore()).prune(new Date(nowMs - PROBE_RETENTION_MS).toISOString());
  }
  const taskStore = await ensureTaskStore();
  const due = taskStore.list()
    .filter((t) => t.enabled && isDue(t, nowMs))
    .sort((a, b) => String(a.lastRunAt || "").localeCompare(String(b.lastRunAt || "")));
  const runs = [];
  for (const task of due) {
    if (g.running.size >= MAX_CONCURRENT_TASK_RUNS) break;
    const run = startTaskRun(taskStore, task, nowMs, { automatic: true });
    if (run) runs.push(run);
  }
  return runs;
}

export function startProbeRunner() {
  if (g.started) return;
  g.started = true;
  const warn = (error) => console.warn(`[PROBES] run failed: ${error?.message || error}`);
  const tick = () => {
    tickProbes().then((runs) => {
      for (const run of runs) {
        run.then((rows) => {
          if (rows.length) console.log(`[PROBES] ${rows.filter((r) => r.ok).length}/${rows.length} ok`);
        }).catch(warn);
      }
    }).catch(warn);
  };
  g.first = setTimeout(() => {
    tick();
    g.timer = setInterval(tick, PROBE_TICK_MS);
    g.timer.unref?.();
  }, PROBE_START_DELAY_MS);
  g.first.unref?.();
}

export function stopProbeRunner() {
  if (g.first) clearTimeout(g.first);
  if (g.timer) clearInterval(g.timer);
  g.first = null;
  g.timer = null;
  g.started = false;
}

export function isTaskRunning(task, nowMs = Date.now()) {
  return g.running.has(task.id) || Date.parse(task.leaseUntil || "") > nowMs;
}

export function getProbeRunnerState() {
  return {
    started: g.started,
    busy: g.running.size > 0,
    lastRunAt: g.lastRunAt,
    lastError: g.lastError,
  };
}

export function summarizeHost() {
  let load = [0, 0, 0];
  try { load = os.loadavg() || load; } catch { load = [0, 0, 0]; }
  return {
    cpus: (() => { try { return os.cpus().length; } catch { return 0; } })(),
    load1: Math.round((load[0] || 0) * 100) / 100,
    load5: Math.round((load[1] || 0) * 100) / 100,
    load15: Math.round((load[2] || 0) * 100) / 100,
    router: getRouterHealth(),
  };
}
