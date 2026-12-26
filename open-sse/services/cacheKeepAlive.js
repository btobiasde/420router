// Prompt-cache keep-alive.
//
// Anthropic keeps a cached conversation for one hour after its last use. A user
// who comes back after 65 minutes pays for the whole context again (2x the input
// price instead of 0.1x). Shortly before the hour is over, the router therefore
// repeats the last request of the conversation, byte for byte, and hangs up as
// soon as the provider has read the cache. That read restarts the hour.
//
// What it costs: one cache read of the context per ping. What it saves: one full
// rewrite if the user returns within the extended time. It pays off for large
// contexts and few pings; both are settings.
//
// The request to repeat is the last one that was sent upstream. It is kept in
// memory only, compressed, and only for conversations that qualify. Nothing is
// written to disk. After a restart there is nothing to repeat until a
// conversation sends its next request.

import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { getExecutor } from "../executors/index.js";
import { proxyAwareFetch } from "../utils/proxyFetch.js";
import { isDraining } from "./liveSessions.js";
import { recordClaudeUtilization } from "./usageCaps.js";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

// Providers whose cache lifetime is known. Others are never pinged.
const CACHE_TTL_MS = { claude: 60 * 60 * 1000 };
// A ping later than this after the last use finds the cache gone and would
// write it again at full price, so it is not sent.
const LATEST_PING_MS = 59 * 60 * 1000;
const SCAN_INTERVAL_MS = 20 * 1000;
// An agent loop sends a request every few seconds. Only the last one before a
// pause is worth compressing.
const SNAPSHOT_DELAY_MS = 45 * 1000;
const RETRY_DELAY_MS = 2 * 60 * 1000;
const PING_ATTEMPTS = 2;
const PING_TIMEOUT_MS = 120 * 1000;
const READ_HIT_RATIO = 0.5;
const BREAKER_MISSES = 3;
const BREAKER_WINDOW_MS = 60 * 60 * 1000;
const BREAKER_PAUSE_MS = 60 * 60 * 1000;
const LOG_KEPT = 200;
const SECRET_HEADERS = /^(authorization|x-api-key|cookie|proxy-authorization|x-goog-api-key)$/i;

export const KEEP_ALIVE_DEFAULTS = Object.freeze({
  enabled: false,
  idleMinutes: 55,
  maxPings: 1,
  minContextTokens: 200000,
  excludedKeyIds: [],
  maxStoreMb: 512,
});
export const KEEP_ALIVE_LIMITS = Object.freeze({
  idleMinutes: [10, 58],
  maxPings: [1, 48],
  minContextTokens: [0, 2000000],
  maxStoreMb: [64, 4096],
  keepWarmHours: [1, 48],
});

// On globalThis because Next bundles this module more than once.
const g = (globalThis.__cacheKeepAlive ??= {
  entries: new Map(),
  deps: null,
  timer: null,
  running: false,
  log: [],
  misses: [],
  pausedUntil: 0,
  pauseReason: null,
  lowMaxTokensRejected: new Set(),
  stats: { pings: 0, hits: 0, misses: 0, errors: 0, readTokens: 0, writeTokens: 0, returns: 0, savedTokens: 0, since: Date.now() },
});

const clamp = (value, [min, max], fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

export function normalizeKeepAliveSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: s.enabled === true,
    idleMinutes: clamp(s.idleMinutes, KEEP_ALIVE_LIMITS.idleMinutes, KEEP_ALIVE_DEFAULTS.idleMinutes),
    maxPings: clamp(s.maxPings, KEEP_ALIVE_LIMITS.maxPings, KEEP_ALIVE_DEFAULTS.maxPings),
    minContextTokens: clamp(s.minContextTokens, KEEP_ALIVE_LIMITS.minContextTokens, KEEP_ALIVE_DEFAULTS.minContextTokens),
    excludedKeyIds: Array.isArray(s.excludedKeyIds) ? [...new Set(s.excludedKeyIds.filter((id) => typeof id === "string" && id))].slice(0, 200) : [],
    maxStoreMb: clamp(s.maxStoreMb, KEEP_ALIVE_LIMITS.maxStoreMb, KEEP_ALIVE_DEFAULTS.maxStoreMb),
  };
}

/**
 * The app layer hands over what this module must not import itself:
 *   loadSettings()                                -> the keepAlive settings object
 *   resolveCredentials(provider, connectionId, model) -> credentials of that account, or null when it must not be used now
 *   bookUsage({ provider, model, usage, connectionId, apiKey })
 *   noteSession(sessionId, info)
 *   providerOverrides(provider)                   -> { headers } or null
 */
export function configureKeepAlive(deps) {
  g.deps = deps;
  if (!g.timer) {
    g.timer = setInterval(() => { scan().catch(() => {}); }, SCAN_INTERVAL_MS);
    g.timer.unref?.();
  }
}

export function resetKeepAlive() {
  if (g.timer) clearInterval(g.timer);
  for (const entry of g.entries.values()) clearTimeout(entry.snapshotTimer);
  Object.assign(g, {
    entries: new Map(), deps: null, timer: null, running: false, log: [], misses: [], pausedUntil: 0, pauseReason: null,
    lowMaxTokensRejected: new Set(),
    stats: { pings: 0, hits: 0, misses: 0, errors: 0, readTokens: 0, writeTokens: 0, returns: 0, savedTokens: 0, since: Date.now() },
  });
}

async function settings() {
  try { return normalizeKeepAliveSettings(await g.deps?.loadSettings?.()); } catch { return normalizeKeepAliveSettings(null); }
}

function storedBytes() {
  let total = 0;
  for (const entry of g.entries.values()) total += entry.blob?.length || 0;
  return total;
}

function drop(entry) {
  clearTimeout(entry.snapshotTimer);
  entry.body = null;
  entry.blob = null;
  if (g.entries.get(entry.key) === entry) g.entries.delete(entry.key);
}

function record(row) {
  g.log.push(row);
  if (g.log.length > LOG_KEPT) g.log.splice(0, g.log.length - LOG_KEPT);
}

function safeHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (!SECRET_HEADERS.test(name) && typeof value === "string") out[name] = value;
  }
  return out;
}

// The copy that is sent as a ping. Only max_tokens may differ: it is not part of
// the cache key. Thinking, effort and tool choice are, so they stay untouched.
// A fixed thinking budget must stay below max_tokens; such a body goes out as is
// and the stream is cut after its first event instead.
function pingBodyOf(body, model) {
  const fixedBudget = body?.thinking?.type === "enabled" && Number(body.thinking.budget_tokens) > 0;
  const copy = { ...body, stream: true };
  if (!fixedBudget && !g.lowMaxTokensRejected.has(model)) copy.max_tokens = 1;
  return copy;
}

/**
 * Remember the request that just went upstream. Returns a function to call once
 * with the usage numbers of the answer ({ prompt, read, write }) or null when the
 * request failed. Returns null when the request is not a candidate.
 */
export function captureKeepAlive({ sessionId, conversationId, provider, model, connectionId, apiKey = null, apiKeyId = null, apiKeyName = null, clientTool = null, rawHeaders = null, url, body, dispatchAt = Date.now() }) {
  try {
    if (!g.deps || !CACHE_TTL_MS[provider] || !sessionId || !conversationId || !connectionId || !url || !body) return null;
    const key = `${sessionId}|${conversationId}`;
    const previous = g.entries.get(key);
    const entry = {
      key, sessionId, conversationId, provider, model, connectionId, apiKey, apiKeyId, apiKeyName, clientTool,
      rawHeaders: safeHeaders(rawHeaders), url, body, blob: null,
      contextTokens: previous?.contextTokens || 0,
      lastTouchAt: dispatchAt, lastRealAt: dispatchAt,
      inFlight: 1, pingsDone: 0, attempts: 0, nextAttemptAt: 0,
      keepWarmUntil: previous?.keepWarmUntil || 0,
      stopped: previous?.stopped || false,
      lastPing: null,
      totalPings: previous?.totalPings || 0,
      snapshotTimer: null,
      // A request that comes back after a ping kept the cache alive: counted once
      // its usage shows whether the cache was read.
      returning: previous && previous.pingsDone > 0 && dispatchAt - previous.lastRealAt > CACHE_TTL_MS[provider]
        ? { pings: previous.pingsDone, awayMs: dispatchAt - previous.lastRealAt }
        : null,
    };
    if (previous) drop(previous);
    g.entries.set(key, entry);

    let settled = false;
    return (usage) => {
      if (settled) return;
      settled = true;
      entry.inFlight = 0;
      if (g.entries.get(key) !== entry) return;
      if (!usage) { drop(entry); return; }
      entry.contextTokens = usage.prompt || entry.contextTokens;
      if (entry.returning) {
        const warm = usage.read >= READ_HIT_RATIO * (usage.prompt || 1);
        if (warm) {
          g.stats.returns += 1;
          g.stats.savedTokens += usage.read;
        }
        record({ at: Date.now(), kind: "return", key, apiKeyName, model, contextTokens: usage.prompt, readTokens: usage.read, writeTokens: usage.write, result: warm ? "warm" : "cold", awayMs: entry.returning.awayMs });
        entry.returning = null;
      }
      qualify(entry).catch(() => {});
    };
  } catch {
    return null;
  }
}

// Keep the request of a conversation that may be pinged; let go of the rest.
async function qualify(entry) {
  const s = await settings();
  if (g.entries.get(entry.key) !== entry) return;
  const wanted = s.enabled && !entry.stopped && !s.excludedKeyIds.includes(entry.apiKeyId)
    && (entry.keepWarmUntil > Date.now() || entry.contextTokens >= s.minContextTokens);
  if (!wanted) { drop(entry); return; }
  clearTimeout(entry.snapshotTimer);
  entry.snapshotTimer = setTimeout(() => { snapshot(entry, s).catch(() => {}); }, SNAPSHOT_DELAY_MS);
  entry.snapshotTimer.unref?.();
}

async function snapshot(entry, s) {
  if (g.entries.get(entry.key) !== entry || !entry.body) return;
  const pingBody = pingBodyOf(entry.body, entry.model);
  entry.loweredMaxTokens = pingBody.max_tokens !== entry.body.max_tokens;
  entry.originalMaxTokens = entry.body.max_tokens;
  const text = JSON.stringify(pingBody);
  entry.body = null;
  const blob = await gzipAsync(text, { level: 1 });
  if (g.entries.get(entry.key) !== entry) return;
  entry.blob = blob;
  // Over the memory limit: the conversations idle the longest go first.
  const limit = s.maxStoreMb * 1024 * 1024;
  if (storedBytes() > limit) {
    const oldest = [...g.entries.values()].filter((e) => e.blob && e !== entry).sort((a, b) => a.lastTouchAt - b.lastTouchAt);
    while (storedBytes() > limit && oldest.length) drop(oldest.shift());
  }
}

function allowedPings(entry, s, now) {
  return entry.keepWarmUntil > now ? Infinity : s.maxPings;
}

function nextPingAt(entry, s) {
  return Math.max(entry.lastTouchAt + s.idleMinutes * 60 * 1000, entry.nextAttemptAt || 0);
}

async function scan(now = Date.now()) {
  if (g.running || !g.deps) return;
  g.running = true;
  try {
    const s = await settings();
    for (const entry of [...g.entries.values()]) {
      const ttl = CACHE_TTL_MS[entry.provider];
      if (entry.inFlight) continue;
      // The cache is gone and so is the reason to keep the request.
      if (now - entry.lastTouchAt > ttl + SCAN_INTERVAL_MS) { drop(entry); continue; }
      if (!s.enabled || entry.stopped || isDraining() || now < g.pausedUntil) continue;
      if (!entry.blob || entry.pingsDone >= allowedPings(entry, s, now)) continue;
      if (now < nextPingAt(entry, s) || now - entry.lastTouchAt > LATEST_PING_MS) continue;
      await ping(entry, { now });
    }
  } finally {
    g.running = false;
  }
}

async function readFirstUsage(response, controller) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;
        let event;
        try { event = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (event?.type === "message_start" && event.message?.usage) return event.message.usage;
        if (event?.type === "error") throw new Error(event.error?.message || "provider error");
      }
    }
  } finally {
    // The cache was read when the answer began; nothing after that is needed.
    controller.abort();
    reader.cancel().catch(() => {});
  }
}

async function send(entry, credentials, text, signalController) {
  const executor = getExecutor(entry.provider);
  const body = JSON.parse(text);
  const headers = executor.buildHeaders({ ...credentials, rawHeaders: entry.rawHeaders }, true, entry.url, entry.model, body);
  const overrides = await g.deps.providerOverrides?.(entry.provider);
  if (overrides?.headers) Object.assign(headers, overrides.headers);
  const proxyOptions = {
    connectionProxyEnabled: credentials?.providerSpecificData?.connectionProxyEnabled === true,
    connectionProxyUrl: credentials?.providerSpecificData?.connectionProxyUrl || "",
    connectionNoProxy: credentials?.providerSpecificData?.connectionNoProxy || "",
    vercelRelayUrl: credentials?.providerSpecificData?.vercelRelayUrl || "",
    proxyPoolId: credentials?.providerSpecificData?.connectionProxyPoolId || null,
    strictProxy: credentials?.providerSpecificData?.strictProxy === true,
  };
  return proxyAwareFetch(entry.url, { method: "POST", headers, body: text, signal: signalController.signal }, proxyOptions);
}

/**
 * Repeat the stored request once. Never throws; the outcome is in the log.
 * @returns {Promise<{result: string, message?: string}>}
 */
async function ping(entry, { now = Date.now(), manual = false } = {}) {
  const base = { at: now, kind: manual ? "manual" : "ping", key: entry.key, apiKeyName: entry.apiKeyName, model: entry.model, contextTokens: entry.contextTokens };
  const fail = (result, message) => {
    entry.attempts += 1;
    entry.nextAttemptAt = now + RETRY_DELAY_MS;
    if (entry.attempts >= PING_ATTEMPTS) entry.pingsDone = Infinity;
    g.stats.errors += 1;
    entry.lastPing = { at: now, result, message };
    record({ ...base, result, message });
    g.deps.noteSession?.(entry.sessionId, sessionInfo(entry));
    return { result, message };
  };
  if (!entry.blob) return { result: "skipped", message: "request not stored" };
  entry.inFlight = 1;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
  try {
    const credentials = await g.deps.resolveCredentials(entry.provider, entry.connectionId, entry.model);
    if (!credentials) return fail("skipped", "account not available");
    let text = (await gunzipAsync(entry.blob)).toString("utf8");
    let response = await send(entry, credentials, text, controller);
    if (response.status === 400 && entry.loweredMaxTokens && entry.originalMaxTokens !== undefined) {
      // This model does not take the shortened answer limit: send its own.
      g.lowMaxTokensRejected.add(entry.model);
      const body = JSON.parse(text);
      body.max_tokens = entry.originalMaxTokens;
      text = JSON.stringify(body);
      entry.blob = await gzipAsync(text, { level: 1 });
      entry.loweredMaxTokens = false;
      response = await send(entry, credentials, text, controller);
    }
    if (entry.provider === "claude") recordClaudeUtilization(entry.connectionId, response.headers);
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 200);
      return fail("error", `HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
    }
    const usage = await readFirstUsage(response, controller);
    if (!usage) return fail("error", "no usage in the answer");
    const read = Number(usage.cache_read_input_tokens) || 0;
    const write = Number(usage.cache_creation_input_tokens) || 0;
    const prompt = (Number(usage.input_tokens) || 0) + read + write;
    const hit = read >= READ_HIT_RATIO * (prompt || 1);
    entry.lastTouchAt = now;
    entry.pingsDone += 1;
    entry.totalPings += 1;
    entry.attempts = 0;
    entry.nextAttemptAt = 0;
    entry.contextTokens = prompt || entry.contextTokens;
    entry.lastPing = { at: now, result: hit ? "hit" : "miss", readTokens: read, writeTokens: write };
    g.stats.pings += 1;
    g.stats.readTokens += read;
    g.stats.writeTokens += write;
    if (hit) g.stats.hits += 1;
    else {
      g.stats.misses += 1;
      g.misses = [...g.misses.filter((at) => now - at < BREAKER_WINDOW_MS), now];
      // Pings that find no cache write it again at full price: stop until someone looked.
      if (g.misses.length >= BREAKER_MISSES) {
        g.pausedUntil = now + BREAKER_PAUSE_MS;
        g.pauseReason = `${g.misses.length} pings in a row found no cache`;
        console.warn(`[KEEPALIVE] paused for ${BREAKER_PAUSE_MS / 60000} min: ${g.pauseReason}`);
      }
    }
    record({ ...base, result: hit ? "hit" : "miss", readTokens: read, writeTokens: write });
    console.log(`[KEEPALIVE] ${hit ? "refreshed" : "MISS"} ${Math.round(prompt / 1000)}k | ${entry.apiKeyName || "-"} ${entry.clientTool || "api"} ${entry.provider}/${entry.model} | read ${Math.round(read / 1000)}k, wrote ${Math.round(write / 1000)}k, ping ${entry.totalPings}`);
    try {
      g.deps.bookUsage?.({
        provider: entry.provider, model: entry.model, connectionId: entry.connectionId, apiKey: entry.apiKey,
        usage: { input_tokens: Number(usage.input_tokens) || 0, output_tokens: Number(usage.output_tokens) || 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation_1h_input_tokens: Number(usage.cache_creation?.ephemeral_1h_input_tokens) || 0, speed: usage.speed },
      });
    } catch { /* booking must not undo a sent ping */ }
    g.deps.noteSession?.(entry.sessionId, sessionInfo(entry));
    return { result: hit ? "hit" : "miss" };
  } catch (error) {
    return fail("error", String(error?.message || error).slice(0, 200));
  } finally {
    clearTimeout(timeout);
    entry.inFlight = 0;
  }
}

function sessionInfo(entry) {
  const ttl = CACHE_TTL_MS[entry.provider];
  return {
    pings: entry.totalPings,
    lastPingAt: entry.lastPing?.at || null,
    lastResult: entry.lastPing?.result || null,
    warmUntil: entry.lastTouchAt + ttl,
    keepWarmUntil: entry.keepWarmUntil || null,
    stopped: entry.stopped,
  };
}

function entryView(entry, s, now) {
  const ttl = CACHE_TTL_MS[entry.provider];
  const allowed = allowedPings(entry, s, now);
  const left = entry.pingsDone < allowed && !entry.stopped && s.enabled && now >= g.pausedUntil;
  return {
    key: entry.key,
    sessionId: entry.sessionId,
    apiKeyId: entry.apiKeyId,
    apiKeyName: entry.apiKeyName,
    clientTool: entry.clientTool,
    provider: entry.provider,
    model: entry.model,
    contextTokens: entry.contextTokens,
    storedBytes: entry.blob?.length || 0,
    stored: !!entry.blob,
    lastRequestAt: entry.lastRealAt,
    warmUntil: entry.lastTouchAt + ttl,
    nextPingAt: left && entry.blob ? nextPingAt(entry, s) : null,
    pingsDone: Number.isFinite(entry.pingsDone) ? entry.pingsDone : entry.totalPings,
    pingsAllowed: Number.isFinite(allowed) ? allowed : null,
    totalPings: entry.totalPings,
    keepWarmUntil: entry.keepWarmUntil > now ? entry.keepWarmUntil : null,
    stopped: entry.stopped,
    lastPing: entry.lastPing,
  };
}

/** Everything the panel shows. */
export async function keepAliveStatus(now = Date.now()) {
  const s = await settings();
  return {
    settings: s,
    limits: KEEP_ALIVE_LIMITS,
    providers: Object.keys(CACHE_TTL_MS),
    paused: now < g.pausedUntil ? { until: g.pausedUntil, reason: g.pauseReason } : null,
    stats: { ...g.stats },
    storedBytes: storedBytes(),
    conversations: [...g.entries.values()].map((entry) => entryView(entry, s, now)).sort((a, b) => b.lastRequestAt - a.lastRequestAt),
    log: [...g.log].reverse(),
  };
}

function findEntries(ref) {
  const entry = g.entries.get(ref);
  if (entry) return [entry];
  return [...g.entries.values()].filter((e) => e.sessionId === ref);
}

/** Ping now, whatever the idle time. For the panel. */
export async function pingNow(ref) {
  const [entry] = findEntries(ref).sort((a, b) => b.contextTokens - a.contextTokens);
  if (!entry) return { result: "skipped", message: "no stored request for this conversation" };
  if (entry.inFlight) return { result: "skipped", message: "a request is running" };
  if (Date.now() - entry.lastTouchAt > CACHE_TTL_MS[entry.provider]) return { result: "skipped", message: "cache already expired" };
  if (!entry.blob && entry.body) await snapshot(entry, await settings());
  return ping(entry, { manual: true });
}

/** Keep one conversation warm for some hours, beyond the ping limit. */
export function keepWarm(ref, hours) {
  const entries = findEntries(ref);
  const h = clamp(hours, KEEP_ALIVE_LIMITS.keepWarmHours, 4);
  for (const entry of entries) {
    entry.keepWarmUntil = Date.now() + h * 60 * 60 * 1000;
    entry.stopped = false;
    if (!Number.isFinite(entry.pingsDone)) entry.pingsDone = 0;
    g.deps?.noteSession?.(entry.sessionId, sessionInfo(entry));
  }
  return entries.length;
}

/** No more pings for this conversation until it sends a request and is released again. */
export function stopKeepAlive(ref, stopped = true) {
  const entries = findEntries(ref);
  for (const entry of entries) {
    entry.stopped = stopped;
    if (stopped) entry.keepWarmUntil = 0;
    g.deps?.noteSession?.(entry.sessionId, sessionInfo(entry));
  }
  return entries.length;
}

/** Lift the automatic pause after pings found no cache. */
export function resumeKeepAlive() {
  g.pausedUntil = 0;
  g.pauseReason = null;
  g.misses = [];
}

export const __test__ = { g, scan, ping, snapshot, pingBodyOf, SNAPSHOT_DELAY_MS };
