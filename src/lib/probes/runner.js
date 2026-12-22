// OpenScale speed probe: every minute one fixed, short prompt goes to each
// OpenScale account through the same OpenAI-compatible chat endpoint the
// router itself uses, and the time to the first output token and the output
// tokens per second are stored. The dashboard shows the values for the day and
// the week.

import { getScheduleState } from "@/lib/accountSchedule/state.js";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo.js";
import { getRouterHealth } from "open-sse/services/routerHealth.js";
import { ensureProbeStore } from "./store.js";

export const PROBE_INTERVAL_MS = 60 * 1000;
const PROBE_START_DELAY_MS = 40 * 1000;
const PROBE_TIMEOUT_MS = 45 * 1000;
const PROBE_MAX_TOKENS = 300;
const PROBE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PROBE_PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;
export const PROBE_PROMPT_VERSION = 2;
export const PROBE_PROMPT = "Write a detailed essay about the history of container shipping.";
const PROBE_MIN_GEN_MS = 250;
const PROBE_MIN_OUTPUT_TOKENS = 50;
const PROBE_IN_FLIGHT_HEADER = "X-Wait-For-Slot";
export const PROBE_PROVIDER = "openscale";

const g = (globalThis.__probeRunner ??= {
  timer: null,
  started: false,
  running: null,
  lastRunAt: null,
  lastError: null,
  pruneAt: 0,
});

function baseUrlOf(connection) {
  const psd = connection.providerSpecificData || {};
  const base = psd.baseUrl || connection.baseUrl || "";
  return String(base || "").replace(/\/+$/, "");
}

// OpenScale connections run on an OpenAI-compatible node whose provider id is
// the node UUID, so the base URL and the provider name decide.
export function isOpenScaleConnection(connection) {
  if (!connection) return false;
  if (connection.provider === PROBE_PROVIDER || connection.name === PROBE_PROVIDER) return true;
  const base = baseUrlOf(connection).toLowerCase();
  return base.includes("openscale.so") || base.includes("openscale.systems");
}

// Every active OpenScale account with a key and a base URL gets a speed probe.
export function probeTargets(connections) {
  return (connections || []).filter((c) => c && c.isActive !== false && c.apiKey && baseUrlOf(c) && isOpenScaleConnection(c) && getScheduleState(c)?.open !== false);
}

async function fetchFor(connection, url, options) {
  if (connection.connectionProxyEnabled && connection.connectionProxyUrl) {
    const { proxyAwareFetch } = await import("open-sse/utils/proxyFetch.js");
    return proxyAwareFetch(url, options, {
      connectionProxyEnabled: true,
      connectionProxyUrl: connection.connectionProxyUrl,
      connectionNoProxy: connection.connectionNoProxy || "",
    });
  }
  return fetch(url, options);
}

function isBusyBody(status, text) {
  return status === 429 && String(text || "").includes("plan_slots_busy");
}

function outputText(chunk) {
  let out = "";
  for (const choice of chunk?.choices || []) {
    const d = choice?.delta || {};
    const text = d.content ?? choice?.text ?? "";
    const reasoning = d.reasoning_content ?? d.reasoning ?? "";
    if (text) out += text;
    if (reasoning) out += reasoning;
  }
  return out;
}

function usageOf(chunk) {
  const u = chunk?.usage;
  if (!u || typeof u !== "object") return null;
  return {
    outputTokens: Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0,
    reasoningTokens: Number(u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens ?? 0) || 0,
  };
}

function emptyRow(connection, model, startedAt) {
  return {
    id: randomUUID(),
    timestamp: new Date(startedAt).toISOString(),
    connectionId: connection.id,
    accountName: connection.name || connection.email || connection.id.slice(0, 8),
    model,
    promptVersion: PROBE_PROMPT_VERSION,
    ok: false,
    ttftMs: null, genMs: null, totalMs: null,
    outputTokens: null, reasoningTokens: null, tps: null,
    status: "error", error: null,
  };
}

// Consume an SSE body. Generation ends at the last content/reasoning chunk,
// not at [DONE] or stream end: the server may keep the stream open long after
// the last token. A final line without a trailing newline is parsed too.
function readStream(reader, startedAt) {
  const decoder = new TextDecoder();
  const state = { firstTokenAt: null, lastTokenAt: null, outputTokens: 0, reasoningTokens: 0, hasUsage: false, streamError: null };
  let buf = "";

  function handleLine(trimmed) {
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let chunk;
    try { chunk = JSON.parse(payload); } catch { return; }
    if (chunk?.error && !Array.isArray(chunk.choices)) {
      const err = chunk.error;
      state.streamError = typeof err === "string" ? err : (err.message || JSON.stringify(err));
      return;
    }
    const usage = usageOf(chunk);
    if (usage) {
      state.outputTokens = usage.outputTokens;
      state.reasoningTokens = usage.reasoningTokens;
      state.hasUsage = true;
    }
    if (outputText(chunk)) {
      const now = Date.now();
      if (state.firstTokenAt == null) state.firstTokenAt = now;
      state.lastTokenAt = now;
    }
  }

  return {
    async run() {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) !== -1) {
          handleLine(buf.slice(0, nl).trim());
          buf = buf.slice(nl + 1);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) handleLine(buf.trim());
      return state;
    },
  };
}

export async function probeOne(connection) {
  const baseUrl = baseUrlOf(connection);
  const model = connection.defaultModel || connection.model || "deepseek/deepseek-v4.1-flash";
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const row = emptyRow(connection, model, startedAt);
  try {
    const res = await fetchFor(connection, `${baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${connection.apiKey}`,
        [PROBE_IN_FLIGHT_HEADER]: "false",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: PROBE_PROMPT }],
        max_tokens: PROBE_MAX_TOKENS,
        stream: true,
        stream_options: { include_usage: true },
      }),
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      row.totalMs = Date.now() - startedAt;
      if (isBusyBody(res.status, text)) {
        // All agent slots are in use by our own traffic; not an OpenScale failure.
        row.ok = false;
        row.status = "busy";
        row.error = "All agent slots busy";
        return row;
      }
      row.status = "error";
      row.error = `HTTP ${res.status}${text ? ` ${text.slice(0, 200)}` : ""}`;
      return row;
    }
    const state = await readStream(res.body.getReader(), startedAt).run();
    if (state.streamError) {
      row.status = "error";
      row.error = String(state.streamError).slice(0, 500);
      row.totalMs = Date.now() - startedAt;
      return row;
    }
    if (state.firstTokenAt == null) {
      row.status = "empty";
      row.error = state.hasUsage && state.outputTokens === 0 ? "No output tokens" : "No output received";
      row.totalMs = Date.now() - startedAt;
      if (state.hasUsage) { row.outputTokens = state.outputTokens; row.reasoningTokens = state.reasoningTokens; }
      return row;
    }
    const genMs = Math.max(0, state.lastTokenAt - state.firstTokenAt);
    const outputTokens = state.hasUsage ? state.outputTokens : null;
    row.ok = true;
    row.status = "ok";
    row.ttftMs = Math.round(state.firstTokenAt - startedAt);
    row.genMs = Math.round(genMs);
    row.totalMs = Math.round(state.lastTokenAt - startedAt);
    row.outputTokens = outputTokens;
    row.reasoningTokens = state.reasoningTokens;
    // Same rule as the live sessions: tok/s over generation, only when the
    // generation phase and the output are long enough to mean something.
    row.tps = outputTokens != null && genMs > PROBE_MIN_GEN_MS && outputTokens >= PROBE_MIN_OUTPUT_TOKENS
      ? Math.round((outputTokens / (genMs / 1000)) * 10) / 10
      : null;
    return row;
  } catch (error) {
    row.status = "error";
    row.error = error?.name === "AbortError" ? `Timeout after ${PROBE_TIMEOUT_MS} ms` : (error?.message || String(error));
    row.totalMs = Date.now() - startedAt;
    return row;
  } finally {
    clearTimeout(timer);
  }
}

export async function runProbeOnce({ connectionId = null } = {}) {
  if (g.running) return g.running;
  g.running = (async () => {
    const startedAt = Date.now();
    try {
      const connections = await getProviderConnections();
      const store = await ensureProbeStore();
      if (connectionId) {
        const one = connections.find((c) => c.id === connectionId);
        const rows = one && isOpenScaleConnection(one) && one.isActive !== false && one.apiKey && baseUrlOf(one)
          ? [await probeOne(one)]
          : [];
        for (const row of rows) store.insert(row);
        g.lastRunAt = new Date(startedAt).toISOString();
        g.lastError = null;
        return rows;
      }
      const targets = probeTargets(connections);
      const rows = await Promise.all(targets.map(async (connection) => {
        try { return await probeOne(connection); } catch (error) {
          const row = emptyRow(connection, connection.defaultModel || connection.model || "", Date.now());
          row.error = error?.message || String(error);
          return row;
        }
      }));
      for (const row of rows) store.insert(row);
      if (Date.now() - g.pruneAt > PROBE_PRUNE_EVERY_MS) {
        g.pruneAt = Date.now();
        store.prune(new Date(Date.now() - PROBE_RETENTION_MS).toISOString());
      }
      g.lastRunAt = new Date(startedAt).toISOString();
      g.lastError = null;
      return rows;
    } catch (error) {
      g.lastError = error?.message || String(error);
      throw error;
    } finally {
      g.running = null;
    }
  })();
  return g.running;
}

export function startProbeRunner() {
  if (g.started) return;
  g.started = true;
  const tick = () => {
    if (g.running) return;
    runProbeOnce().then((rows) => {
      if (rows?.length) {
        const ok = rows.filter((r) => r.ok).length;
        console.log(`[PROBES] ${ok}/${rows.length} ok`);
      }
    }).catch((error) => {
      console.warn(`[PROBES] run failed: ${error?.message || error}`);
    });
  };
  const first = setTimeout(tick, PROBE_START_DELAY_MS);
  first.unref?.();
  g.timer = setInterval(tick, PROBE_INTERVAL_MS);
  g.timer.unref?.();
}

export function stopProbeRunner() {
  if (g.timer) clearInterval(g.timer);
  g.timer = null;
  g.started = false;
}

export function getProbeRunnerState() {
  return {
    started: g.started,
    busy: !!g.running,
    intervalMs: PROBE_INTERVAL_MS,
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
