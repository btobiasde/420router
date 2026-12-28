// Live session tracking and session instructions.
//
// A session is one conversation of one client: a Claude Code conversation, a
// Cursor chat. The key combines the API key, the client, the client's own
// session id (if any) and a hash of the first user turn, so a Claude Code
// subagent (same session header, different conversation) gets its own row.
// Only metrics are stored, never message content.
//
// Sessions live in memory and are written to the `sessions` table on a short
// interval (see src/lib/db/repos/sessionsRepo.js), so the request path never
// waits for the DB and the dashboard survives a restart.
//
// Session instructions are operator messages to the model of one session or of
// all active sessions. They must not break the prompt cache or a Claude thinking
// block's history binding. So an instruction is appended once, right after the
// newest message of a request, and then replayed at that same position, byte
// for byte, on every later request of the session: from the provider's view the
// history stays append-only. The position (the client's message count at
// delivery) is persisted. If the client's history shrinks below it (compaction),
// the instruction is retired for that session and never placed again.

import { createHash } from "node:crypto";
import { FORMATS } from "../translator/formats.js";
import { ROLE } from "../translator/schema/index.js";
import { rewriteCause } from "./prefixTracker.js";
import { ranFast } from "./fastMode.js";

const SESSION_CAP = 2000;
const SESSION_CONNECTIONS_KEPT = 10;
const IDLE_MS = 60 * 60 * 1000;
const CACHE_WARM_MS = 60 * 60 * 1000;
const EFFORT_CHANGES_KEPT = 50;
const HANDLE_MAX_MS = 2 * 60 * 60 * 1000;
const FLUSH_INTERVAL_MS = 15 * 1000;
const SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const INSTRUCTION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const FIRST_TURN_HASH_CHARS = 4096;
const INSTRUCTION_MAX_CHARS = 4000;
const REWRITE_MIN_TOKENS = 30000;
const REWRITE_MIN_RATIO = 0.3;
const REWRITES_KEPT = 20;
const LIVE_RING_RETENTION_MS = 2 * 60 * 60 * 1000;
const LIVE_RING_CAP = 20000;
const LIVE_RING_PRUNE_EVERY_MS = 5 * 60 * 1000;

export const INSTRUCTION_PREFIX = "[Router operator message]";
export const BROADCAST_TARGET = "*";
export const SESSION_LIMITS = { INSTRUCTION_MAX_CHARS, IDLE_MS };

const g = (globalThis.__liveSessions ??= {
  sessions: new Map(),
  dirty: new Set(),
  instructions: new Map(),
  efforts: new Map(),
  draining: false,
  drainStartedAt: null,
  inFlight: 0,
  loaded: false,
  timer: null,
  store: null,
  ring: null,
  ringSize: 0,
  ringHead: 0,
  ringSeeded: false,
  ringPrunedAt: 0,
});

function safe(fn, fallback = null) {
  try { return fn(); } catch (error) {
    console.warn(`[SESSIONS] ${error.message}`);
    return fallback;
  }
}

// The DB layer is injected so this module stays testable and free of the Next
// alias graph. Store methods are synchronous (better-sqlite3).
export function configureSessionStore(store) {
  g.store = store;
  if (!g.loaded && store) {
    g.loaded = true;
    safe(() => {
      for (const row of store.loadSessions?.(Date.now() - SESSION_RETENTION_MS) || []) {
        if (g.sessions.has(row.id)) continue;
        const s = { ...row, inFlight: 0 };
        // Cache reads can never exceed the context they are part of; rows from
        // a build that counted Anthropic usage raw start their counters fresh.
        if ((s.cacheReadTokens || 0) > (s.promptTokens || 0)) {
          Object.assign(s, { promptTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, rewrites: 0 });
          g.dirty.add(s.id);
        }
        g.sessions.set(s.id, s);
        if (s.effortLog) g.efforts.set(effortKey(s.id, s.effortLog.model), s.effortLog);
      }
      for (const ins of store.loadInstructions?.(Date.now() - INSTRUCTION_RETENTION_MS) || []) {
        if (!g.instructions.has(ins.id)) g.instructions.set(ins.id, ins);
      }
      seedRingFromSessions();
    });
  }
  if (!g.timer) {
    g.timer = setInterval(flushSessions, FLUSH_INTERVAL_MS);
    g.timer.unref?.();
  }
}

export function resetLiveSessions() {
  if (g.timer) clearInterval(g.timer);
  Object.assign(g, {
    sessions: new Map(), dirty: new Set(), instructions: new Map(), efforts: new Map(),
    draining: false, drainStartedAt: null, inFlight: 0, loaded: false, timer: null, store: null,
    ring: null, ringSize: 0, ringHead: 0, ringSeeded: false, ringPrunedAt: 0,
  });
}

// Caches are per model, so a side request on another model has its own log.
const effortKey = (sessionId, model) => `${sessionId}|${model}`;

function messagesOf(body) {
  if (Array.isArray(body?.messages)) return body.messages;
  if (Array.isArray(body?.input)) return body.input;
  return [];
}

// Cache markers move between turns (clients re-place them on every request),
// so they are not part of the conversation identity.
function stableJson(value) {
  return JSON.stringify(value ?? "", (k, v) => (k === "cache_control" ? undefined : v));
}

function firstUserTurn(body) {
  for (const m of messagesOf(body)) {
    if (m?.role === ROLE.USER) {
      return typeof m.content === "string" ? m.content : stableJson(m.content);
    }
  }
  return "";
}

// Raw image and file data is no text: whatever its size, a model reads it as
// roughly this much.
const MEDIA_CHARS = 6000;
const MEDIA_TYPES = new Set(["image", "image_url", "input_image", "document", "file", "input_file", "input_audio"]);

function textChars(value) {
  if (typeof value === "string") return value.length > MEDIA_CHARS && value.startsWith("data:") ? MEDIA_CHARS : value.length;
  if (!value || typeof value !== "object") return 0;
  if (MEDIA_TYPES.has(value.type) || value.inlineData || value.inline_data) return MEDIA_CHARS;
  let sum = 0;
  for (const item of Array.isArray(value) ? value : Object.values(value)) sum += textChars(item);
  return sum;
}

/**
 * Fingerprint of the whole first user turn, and the size of the request as text.
 * sessionKeyFor() only reads the start of that turn, which is the same CLAUDE.md
 * for every subagent of a Claude Code session.
 */
export function agentFingerprint(body) {
  const first = firstUserTurn(body);
  return first ? { start: createHash("sha256").update(first).digest("hex").slice(0, 12), messages: messagesOf(body).length, chars: textChars(body) } : null;
}

/**
 * Stable key for one conversation. Null when the request has no user turn
 * (warmups, probes): those are not tracked.
 */
export function sessionKeyFor({ apiKeyId, clientTool, clientSessionId, body }) {
  const first = firstUserTurn(body);
  if (!first) return null;
  const h = createHash("sha256")
    .update(`${apiKeyId || "-"}|${clientTool || "-"}|${clientSessionId || "-"}|${first.slice(0, FIRST_TURN_HASH_CHARS)}`)
    .digest("hex")
    .slice(0, 16);
  return `${clientTool || "api"}:${h}`;
}

function newSession(id, info, now) {
  return {
    id,
    apiKeyId: info.apiKeyId || null,
    apiKeyName: info.apiKeyName || null,
    clientTool: info.clientTool || null,
    clientSessionId: info.clientSessionId || null,
    startedAt: now,
    lastSeenAt: now,
    requests: 0,
    inFlight: 0,
    model: null,
    provider: null,
    connectionId: null,
    connections: {},
    effort: null,
    messages: 0,
    contextTokens: 0,
    promptTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    rewrites: 0,
    errors: 0,
    lastLatencyMs: null,
    lastTtftMs: null,
    timings: [],
  };
}

// ---- Per-request timing ----
//
// Where the time of one request went, in milliseconds:
//   upload   client -> router body transfer (nginx timestamp header, if set)
//   wait     router waited for a rate-limit reset or tried other accounts
//   router   router work: auth, translation, savers, until the provider call
//   ttft     provider call sent -> first byte back (Anthropic queue + prefill)
//   gen      first byte -> last byte (model generating)
//   total    request received by the router -> response finished
// Speed is output tokens per second over the generation phase.

const TIMINGS_KEPT = 40;

function round(n) {
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : null;
}

export function buildTiming({ receivedAt, dispatchAt, firstByteAt, endAt, waitMs = 0, attempts = 1, uploadMs = null, usage = null, ok = true, model = null }) {
  const nums = usage ? usageNumbers(usage) : { prompt: 0, read: 0, write: 0, out: 0 };
  const start = Number.isFinite(receivedAt) ? receivedAt : dispatchAt;
  const routerMs = Number.isFinite(dispatchAt) && Number.isFinite(start) ? dispatchAt - start - (waitMs || 0) : null;
  const ttftMs = Number.isFinite(firstByteAt) && Number.isFinite(dispatchAt) ? firstByteAt - dispatchAt : null;
  const genMs = Number.isFinite(endAt) && Number.isFinite(firstByteAt) ? endAt - firstByteAt : null;
  return {
    at: endAt || Date.now(),
    ok,
    model,
    attempts,
    uploadMs: round(uploadMs),
    waitMs: round(waitMs),
    routerMs: round(routerMs),
    ttftMs: round(ttftMs),
    genMs: round(genMs),
    totalMs: round(Number.isFinite(endAt) && Number.isFinite(start) ? endAt - start : null),
    outTokens: nums.out,
    contextTokens: nums.prompt,
    cacheWriteTokens: nums.write,
    tps: genMs > 250 && nums.out > 0 ? Math.round((nums.out / (genMs / 1000)) * 10) / 10 : null,
  };
}

function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.floor(p * v.length))];
}

export function summarizeTimings(timings) {
  const list = (timings || []).filter((t) => t && t.ok !== false);
  const col = (k) => list.map((t) => t[k]);
  return {
    count: list.length,
    routerP50: percentile(col("routerMs"), 0.5),
    routerP90: percentile(col("routerMs"), 0.9),
    ttftP50: percentile(col("ttftMs"), 0.5),
    ttftP90: percentile(col("ttftMs"), 0.9),
    tpsP50: percentile(col("tps"), 0.5),
    totalP50: percentile(col("totalMs"), 0.5),
    totalP90: percentile(col("totalMs"), 0.9),
    waitTotal: list.reduce((a, t) => a + (t.waitMs || 0), 0),
    retried: list.filter((t) => (t.attempts || 1) > 1).length,
    uploadP90: percentile(col("uploadMs"), 0.9),
  };
}

function evictIfNeeded() {
  if (g.sessions.size <= SESSION_CAP) return;
  const oldest = [...g.sessions.values()].filter((s) => s.inFlight === 0).sort((a, b) => a.lastSeenAt - b.lastSeenAt);
  for (const s of oldest.slice(0, g.sessions.size - SESSION_CAP)) {
    g.sessions.delete(s.id);
    g.dirty.delete(s.id);
  }
}

function ensureRing() {
  if (!g.ring) g.ring = new Array(LIVE_RING_CAP).fill(null);
  return g.ring;
}

function ringPush(row) {
  const ring = ensureRing();
  ring[g.ringHead] = row;
  g.ringHead = (g.ringHead + 1) % LIVE_RING_CAP;
  if (g.ringSize < LIVE_RING_CAP) g.ringSize++;
}

function ringRowsUnsorted() {
  if (!g.ring || !g.ringSize) return [];
  const out = [];
  for (let i = 0; i < LIVE_RING_CAP; i++) if (g.ring[i]) out.push(g.ring[i]);
  return out;
}

function seedRingFromSessions() {
  if (g.ringSeeded) return;
  ensureRing();
  const cutoff = Date.now() - LIVE_RING_RETENTION_MS;
  const existing = new Set();
  for (const row of ringRowsUnsorted()) existing.add(`${row.sessionId ?? ""}|${row.at}|${row.totalMs}`);
  const rows = [];
  for (const s of g.sessions.values()) {
    for (const t of s.timings || []) {
      if (!t || !Number.isFinite(t.at) || t.at < cutoff) continue;
      const sessionId = t.sessionId ?? s.id;
      if (existing.has(`${sessionId}|${t.at}|${t.totalMs}`)) continue;
      rows.push({
        ...t,
        provider: t.provider === undefined ? s.provider ?? null : t.provider,
        connectionId: t.connectionId === undefined ? s.connectionId ?? null : t.connectionId,
        sessionId,
        cacheReadTokens: t.cacheReadTokens ?? 0,
      });
    }
  }
  rows.sort((a, b) => a.at - b.at);
  for (const row of rows) ringPush(row);
  g.ringSeeded = true;
}

function pruneRing(now) {
  if (!g.ring || !g.ringSize) return;
  if (now - (g.ringPrunedAt || 0) < LIVE_RING_PRUNE_EVERY_MS) return;
  g.ringPrunedAt = now;
  const cutoff = now - LIVE_RING_RETENTION_MS;
  for (let i = 0; i < LIVE_RING_CAP; i++) {
    const row = g.ring[i];
    if (row && row.at < cutoff) g.ring[i] = null;
  }
  let size = 0;
  for (let i = 0; i < LIVE_RING_CAP; i++) if (g.ring[i]) size++;
  g.ringSize = size;
  if (size === 0) g.ringHead = 0;
}

export function getLiveTimings(sinceMs, { connectionId = null } = {}) {
  seedRingFromSessions();
  pruneRing(Date.now());
  const since = Number.isFinite(sinceMs) ? sinceMs : 0;
  const rows = ringRowsUnsorted().filter((r) => r && r.at >= since && (!connectionId || r.connectionId === connectionId));
  rows.sort((a, b) => a.at - b.at);
  return rows;
}

export function getLiveRingOldestAt() {
  if (!g.ring || !g.ringSize) return null;
  let oldest = null;
  for (let i = 0; i < LIVE_RING_CAP; i++) {
    const row = g.ring[i];
    if (row && (oldest === null || row.at < oldest)) oldest = row.at;
  }
  return oldest;
}

// Context = everything the model read: uncached input + cache reads + cache
// writes. Anthropic reports input without the cache (input 2, cache read 630K).
// Some stream paths carry both the raw Anthropic fields and an OpenAI-style
// cached_tokens, so the raw fields decide whenever they are present; else the
// shared canonical form (prompt already includes the cache).
function usageNumbers(usage) {
  const u = usage || {};
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const out = num(u.completion_tokens ?? u.output_tokens);
  const read = num(u.cache_read_input_tokens ?? u.cached_tokens ?? u.prompt_tokens_details?.cached_tokens);
  const write = num(u.cache_creation_input_tokens ?? u.prompt_tokens_details?.cache_creation_tokens);
  const base = num(u.input_tokens ?? u.prompt_tokens);
  // Anthropic's input excludes the cache; a canonical prompt includes it and
  // is therefore at least read + write. input_tokens is always the raw form.
  const included = u.input_tokens === undefined && read + write > 0 && base >= read + write;
  return { prompt: included ? base : base + read + write, read, write, out };
}

const NOOP_HANDLE = Object.freeze({ id: null, usage() {}, end() {}, firstByte() {} });

const REWRITE_TEXT = {
  growth: "large new content",
  expired: "cache expired",
  head: "tools or system prompt changed",
  edit: "an earlier message changed",
  account: "served by another account",
  settings: "request settings changed",
  provider: "prefix unchanged",
  unknown: "no earlier request to compare",
};

// Why a conversation was written to the cache again, kept with the session. A
// first request ("new") and plain growth are counted but not logged: nothing was lost.
function recordRewrite(s, why, { model, provider, write, read }) {
  s.rewriteCauses = { ...(s.rewriteCauses || {}), [why.cause]: (s.rewriteCauses?.[why.cause] || 0) + 1 };
  s.rewriteLog = [...(s.rewriteLog || []), { at: Date.now(), model, writeTokens: write, readTokens: read, ...why }].slice(-REWRITES_KEPT);
  if (why.cause !== "new" && why.cause !== "growth") {
    const idle = Number.isFinite(why.idleMs) ? `, ${Math.round(why.idleMs / 60000)} min since the last request` : "";
    const where = why.where ? ` at ${why.where}${why.sizeBefore != null ? ` (${why.sizeBefore} -> ${why.sizeNow ?? "gone"} chars)` : ""}` : "";
    console.log(`[CACHE] rewrite ${Math.round(write / 1000)}k, read ${Math.round(read / 1000)}k | ${s.apiKeyName || "-"} ${s.clientTool || "api"} ${provider}/${model} | ${REWRITE_TEXT[why.cause] || why.cause}${where}${idle}`);
  }
  return why;
}

/**
 * Register a request at dispatch. Returns a handle; call usage() when the
 * provider usage is known and end() when the response is finished. Both are
 * idempotent, any order. The global in-flight count (for drain) covers every
 * dispatched request, tracked or not.
 */
export function beginSessionRequest({ sessionId, apiKeyId, apiKeyName, clientTool, clientSessionId, model, provider, connectionId, effort, body, startedAt = Date.now(), timing = null, prefix = null } = {}) {
  return safe(() => {
    g.inFlight++;
    let s = null;
    if (sessionId) {
      const now = Date.now();
      s = g.sessions.get(sessionId);
      if (!s) {
        s = newSession(sessionId, { apiKeyId, apiKeyName, clientTool, clientSessionId }, now);
        g.sessions.set(sessionId, s);
        evictIfNeeded();
      }
      s.lastSeenAt = now;
      s.inFlight++;
      s.model = model || s.model;
      s.provider = provider || s.provider;
      s.connectionId = connectionId || s.connectionId;
      if (connectionId) {
        s.connections ||= {};
        const prev = s.connections[connectionId];
        s.connections[connectionId] = { provider, requests: (prev?.requests || 0) + 1, lastAt: now };
        const ids = Object.keys(s.connections);
        if (ids.length > SESSION_CONNECTIONS_KEPT) {
          ids.sort((a, b) => s.connections[a].lastAt - s.connections[b].lastAt);
          delete s.connections[ids[0]];
        }
      }
      s.effort = effort || s.effort;
      s.effortLog = g.efforts.get(effortKey(sessionId, model)) || s.effortLog || null;
      s.messages = messagesOf(body).length || s.messages;
      if (apiKeyName) s.apiKeyName = apiKeyName;
      g.dirty.add(sessionId);
    }

    let ended = false;
    let usageApplied = false;
    let lastUsage = null;
    let firstByteAt = null;
    let ok = true;
    let rewrite = null;
    const dispatchAt = Date.now();
    // `aborted`: the client stopped the request itself, which is no failure.
    const end = ({ ok: success = true, aborted = false } = {}) => {
      if (ended) return;
      ended = true;
      clearTimeout(watchdog);
      // A request that ends without usage has nothing to report to its listener.
      if (!usageApplied) { try { handle.onUsage?.(null); } catch { /* see usage() */ } }
      g.inFlight = Math.max(0, g.inFlight - 1);
      if (!s) return;
      if (!success) ok = false;
      const endAt = Date.now();
      s.inFlight = Math.max(0, s.inFlight - 1);
      s.lastSeenAt = endAt;
      s.requests++;
      if (!ok && !aborted) s.errors++;
      s.lastLatencyMs = endAt - startedAt;
      const t = buildTiming({
        receivedAt: timing?.receivedAt ?? startedAt,
        dispatchAt,
        firstByteAt,
        endAt,
        waitMs: timing?.waitMs || 0,
        attempts: timing?.attempts || 1,
        uploadMs: timing?.uploadMs ?? null,
        usage: lastUsage,
        ok,
        model: model ?? null,
      });
      // Parallel requests can change the session's current route before this one ends.
      t.provider = provider ?? null;
      t.connectionId = connectionId ?? null;
      t.cacheReadTokens = lastUsage ? usageNumbers(lastUsage).read : 0;
      t.speed = lastUsage && ranFast(lastUsage, handle.speed) ? "fast" : null;
      if (rewrite) t.rewrite = rewrite.cause;
      ringPush({ ...t, sessionId: s.id });
      s.timings = [...(s.timings || []), t].slice(-TIMINGS_KEPT);
      g.dirty.add(s.id);
    };
    // Safety net: a response path that never reports back must not hold a
    // drain forever or leave a session "running".
    const watchdog = setTimeout(() => end({ ok: false }), HANDLE_MAX_MS);
    watchdog.unref?.();

    const usage = (u, { ttftAt = null } = {}) => {
      if (Number.isFinite(ttftAt) && !firstByteAt) firstByteAt = ttftAt;
      if (usageApplied || !s || !u) return;
      usageApplied = true;
      lastUsage = u;
      const { prompt, read, write, out } = usageNumbers(u);
      if (prefix?.usage) prefix.usage.cachedPrefix = read + write;
      s.contextTokens = prompt || s.contextTokens;
      s.promptTokens += prompt;
      s.cacheReadTokens += read;
      s.cacheWriteTokens += write;
      s.outputTokens += out;
      if (ranFast(u, handle.speed)) {
        const f = s.fastTokens || { prompt: 0, read: 0, write: 0, out: 0 };
        s.fastTokens = { prompt: f.prompt + prompt, read: f.read + read, write: f.write + write, out: f.out + out };
      }
      if (write > Math.max(REWRITE_MIN_TOKENS, REWRITE_MIN_RATIO * prompt)) {
        s.rewrites++;
        rewrite = recordRewrite(s, rewriteCause(prefix, provider, { read, write, prompt }), { model, provider, write, read });
      }
      if (Number.isFinite(ttftAt)) s.lastTtftMs = ttftAt - startedAt;
      g.dirty.add(s.id);
      try { handle.onUsage?.({ prompt, read, write, out }); } catch { /* listeners must not break accounting */ }
    };

    // First byte from the provider, for paths that report it separately.
    const firstByte = (at = Date.now()) => {
      if (!firstByteAt) firstByteAt = at;
    };

    // onUsage: set by the caller to hear the numbers of this request once.
    // speed: "fast" when the request went out in fast mode.
    const handle = { id: s?.id || null, usage, end, firstByte, onUsage: null, speed: null };
    return handle;
  }, NOOP_HANDLE) || NOOP_HANDLE;
}

/** What the cache keep-alive did for a session, for the dashboard. */
/**
 * A request the router turned away without asking a provider (every account is
 * locked). It belongs in the live error counts, but not in the session's own
 * timings: a retrying client would push out the measured ones.
 */
export function noteRejectedRequest({ sessionId = null, model = null, provider = null, receivedAt = Date.now() } = {}) {
  return safe(() => {
    const endAt = Date.now();
    const s = sessionId ? g.sessions.get(sessionId) : null;
    if (s) {
      s.requests++;
      s.errors++;
      s.lastSeenAt = endAt;
      g.dirty.add(sessionId);
    }
    const t = buildTiming({ receivedAt, dispatchAt: endAt, endAt, ok: false, model });
    ringPush({ ...t, provider, connectionId: null, sessionId });
  });
}

export function noteSessionKeepAlive(sessionId, info) {
  const s = g.sessions.get(sessionId);
  if (!s) return;
  s.keepAlive = info;
  g.dirty.add(sessionId);
}

export function sessionStatus(s, now = Date.now()) {
  if (s.inFlight > 0) return "running";
  if (now - s.lastSeenAt < IDLE_MS) return "idle";
  return "inactive";
}

export function listSessions({ includeInactive = false } = {}) {
  const now = Date.now();
  return [...g.sessions.values()]
    .map((s) => ({ ...s, status: sessionStatus(s, now) }))
    .filter((s) => includeInactive || s.status !== "inactive")
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export function getSession(id) {
  const s = g.sessions.get(id);
  return s ? { ...s, status: sessionStatus(s) } : null;
}

/** Live view of one conversation (not a copy), or null. */
export function sessionActivity(id) {
  return g.sessions.get(id) || null;
}

/**
 * Account that served this conversation last on this provider, while its prompt
 * cache can still be warm. Null when there is none.
 */
export function warmConnectionFor(sessionId, provider, now = Date.now()) {
  let best = null;
  for (const [id, c] of Object.entries(g.sessions.get(sessionId)?.connections || {})) {
    if (c.provider !== provider || now - c.lastAt > CACHE_WARM_MS) continue;
    if (!best || c.lastAt > best.lastAt) best = { id, lastAt: c.lastAt };
  }
  return best?.id || null;
}

/**
 * Effort of a conversation without losing its prompt cache. A changed top-level
 * effort drops the cache of the whole history, so the level the conversation
 * started with stays and each change is a system message at the point where it
 * happened, sent again at that place on every later request.
 * Returns the messages and top-level effort to send, or null to send as is.
 */
export function planSessionEffort(sessionId, { model, effort, messages }, now = Date.now()) {
  return safe(() => {
    if (!sessionId || !effort || !Array.isArray(messages) || !messages.length) return null;
    const key = effortKey(sessionId, model);
    let log = g.efforts.get(key);
    const count = messages.length;
    // A cold cache has nothing to protect. A place inside a tool exchange means the
    // client rewrote its history.
    const fits = ({ at }) => messages[at - 1]?.role === ROLE.USER && (at === count || messages[at].role === ROLE.ASSISTANT);
    const kept = log?.changes.filter(({ at }) => at <= count) || [];
    if (!log || now - log.lastAt > CACHE_WARM_MS || kept.length > EFFORT_CHANGES_KEPT || !kept.every(fits)) {
      log = { model, base: effort, changes: [] };
    } else {
      log = { ...log, changes: kept };
    }
    const current = log.changes.at(-1)?.effort || log.base;
    if (effort !== current && !fits({ at: count })) log = { model, base: effort, changes: [] };
    else if (effort !== current) log.changes = [...log.changes.filter(({ at }) => at !== count), { at: count, effort }];
    log.lastAt = now;
    g.efforts.delete(key);
    g.efforts.set(key, log);
    if (g.efforts.size > SESSION_CAP) g.efforts.delete(g.efforts.keys().next().value);
    if (!log.changes.length) return null;

    const out = [...messages];
    for (const { at, effort: level } of log.changes.toReversed()) {
      out.splice(at, 0, { role: ROLE.SYSTEM, content: [], output_config: { effort: level } });
    }
    return { effort: log.base, messages: out };
  });
}

export function flushSessions() {
  if (!g.store || !g.dirty.size) return 0;
  const rows = [];
  for (const id of g.dirty) {
    const s = g.sessions.get(id);
    if (s) rows.push(s);
  }
  g.dirty.clear();
  try {
    g.store.upsertSessions(rows);
    g.store.pruneSessions?.(Date.now() - SESSION_RETENTION_MS);
  } catch (error) {
    for (const s of rows) g.dirty.add(s.id);
    console.warn(`[SESSIONS] flush failed: ${error.message}`);
  }
  return rows.length;
}

// ---- Drain (zero-downtime switch) ----

export function startDrain() {
  if (!g.draining) {
    g.draining = true;
    g.drainStartedAt = Date.now();
    flushSessions();
  }
  return drainStatus();
}

export function isDraining() {
  return g.draining;
}

export function drainStatus() {
  return { draining: g.draining, drainStartedAt: g.drainStartedAt, inFlight: g.inFlight };
}

// ---- Instructions ----

export function normalizeInstructionText(text) {
  const t = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!t) return null;
  return t.length > INSTRUCTION_MAX_CHARS ? t.slice(0, INSTRUCTION_MAX_CHARS) : t;
}

function persistInstruction(ins) {
  safe(() => g.store?.saveInstruction?.(ins));
}

export function queueInstruction({ id, target, text, createdBy = null, expiresAt = null }) {
  const clean = normalizeInstructionText(text);
  if (!id || !clean || !target) return null;
  const ins = { id, target, text: clean, createdAt: Date.now(), createdBy, expiresAt, cancelledAt: null, deliveredTo: {}, retiredFor: {} };
  g.instructions.set(id, ins);
  persistInstruction(ins);
  return ins;
}

// Stops further deliveries. Sessions that already received it keep replaying
// it: removing it from their history would be an edit of an earlier turn.
export function cancelInstruction(id) {
  const ins = g.instructions.get(id);
  if (!ins || ins.cancelledAt) return false;
  ins.cancelledAt = Date.now();
  persistInstruction(ins);
  return true;
}

export function listInstructions() {
  return [...g.instructions.values()].sort((a, b) => b.createdAt - a.createdAt);
}

// Another process (the other container during a switch) may have delivered it.
function refreshFromStore(ins) {
  const stored = safe(() => g.store?.getInstruction?.(ins.id));
  if (!stored) return;
  ins.deliveredTo = { ...(stored.deliveredTo || {}), ...(ins.deliveredTo || {}) };
  ins.retiredFor = { ...(stored.retiredFor || {}), ...(ins.retiredFor || {}) };
  if (stored.cancelledAt && !ins.cancelledAt) ins.cancelledAt = stored.cancelledAt;
}

function candidates(sessionId, now) {
  const out = [];
  for (const ins of g.instructions.values()) {
    if (ins.target !== sessionId && ins.target !== BROADCAST_TARGET) continue;
    if (ins.retiredFor?.[sessionId]) continue;
    out.push(ins);
  }
  return out
    .map((ins) => ({ ins, anchor: ins.deliveredTo?.[sessionId] ?? null }))
    .filter(({ ins, anchor }) => {
      if (anchor != null) return true;
      if (ins.cancelledAt) return false;
      if (ins.expiresAt && now > ins.expiresAt) return false;
      // A broadcast reaches sessions that were active when it was sent, not
      // chats opened afterwards.
      if (ins.target === BROADCAST_TARGET) {
        const s = g.sessions.get(sessionId);
        if (!s || s.startedAt > ins.createdAt || ins.createdAt - s.lastSeenAt > IDLE_MS) return false;
      }
      return true;
    });
}

export function instructionText(ins) {
  return `${INSTRUCTION_PREFIX} ${ins.text}`;
}

// Insert operator texts (in order) at a message index without editing earlier
// turns. Mutates `messages`.
//
// Claude: text blocks appended to the user turn just before the index, or one
// new user turn. OpenAI chat: separate user turns. Not role "system": the
// OpenAI to Claude translator hoists system messages into the top-level system
// prompt, which would rewrite the cached prefix of the whole chat.
export function placeInstructions(messages, index, texts, format) {
  const idx = Math.min(index, messages.length);
  const prev = messages[idx - 1];
  if (format === FORMATS.CLAUDE) {
    const blocks = texts.map((text) => ({ type: "text", text }));
    if (prev?.role === ROLE.USER) {
      const content = typeof prev.content === "string"
        ? [{ type: "text", text: prev.content }]
        : Array.isArray(prev.content) ? [...prev.content] : [];
      messages[idx - 1] = { ...prev, content: [...content, ...blocks] };
      return;
    }
    messages.splice(idx, 0, { role: ROLE.USER, content: blocks });
    return;
  }
  messages.splice(idx, 0, ...texts.map((text) => ({ role: ROLE.USER, content: text })));
}

/**
 * Place delivered and due instructions into the client body before
 * translation. Returns the ids delivered for the first time. Never throws.
 * Must run on a per-attempt copy of the body (chat.js copies it per account).
 */
export function applySessionInstructions(body, sessionId, format) {
  return safe(() => {
    if (!sessionId || !Array.isArray(body?.messages) || !body.messages.length) return [];
    if (format !== FORMATS.CLAUDE && format !== FORMATS.OPENAI) return [];
    const list = candidates(sessionId, Date.now());
    if (!list.length) return [];

    const count = body.messages.length;
    const lastIsUser = body.messages[count - 1]?.role === ROLE.USER || body.messages[count - 1]?.role === ROLE.TOOL;
    const placements = [];
    const delivered = [];
    for (const item of list) {
      if (item.anchor != null) {
        if (item.anchor > count) {
          item.ins.retiredFor = { ...(item.ins.retiredFor || {}), [sessionId]: Date.now() };
          persistInstruction(item.ins);
          continue;
        }
        placements.push(item);
        continue;
      }
      // Deliver only on a request that ends with the client's newest input, so
      // the text lands after it and before the model's next reply.
      if (!lastIsUser) continue;
      refreshFromStore(item.ins);
      const known = item.ins.deliveredTo?.[sessionId];
      if (known != null) {
        if (known <= count) placements.push({ ins: item.ins, anchor: known });
        continue;
      }
      item.ins.deliveredTo = { ...(item.ins.deliveredTo || {}), [sessionId]: count };
      persistInstruction(item.ins);
      placements.push({ ins: item.ins, anchor: count });
      delivered.push(item.ins.id);
    }
    if (!placements.length) return delivered;

    const byAnchor = new Map();
    for (const p of placements) {
      if (!byAnchor.has(p.anchor)) byAnchor.set(p.anchor, []);
      if (!byAnchor.get(p.anchor).includes(p.ins)) byAnchor.get(p.anchor).push(p.ins);
    }
    // Highest index first, so an insertion never shifts a later one. Within
    // one index the order is fixed (creation time, then id): same bytes on
    // every replay.
    const messages = [...body.messages];
    for (const anchor of [...byAnchor.keys()].sort((a, b) => b - a)) {
      const texts = byAnchor.get(anchor)
        .sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)))
        .map(instructionText);
      placeInstructions(messages, anchor, texts, format);
    }
    body.messages = messages;
    return delivered;
  }, []) || [];
}

export const __test__ = { g, candidates };
