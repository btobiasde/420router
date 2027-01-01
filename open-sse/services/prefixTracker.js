// Why was a conversation written to the prompt cache again?
//
// Providers cache a byte-exact prefix. A request that reads little and writes a
// lot either starts a conversation, comes after the cache entry expired, or
// carries a prefix that no longer matches the previous request. To tell these
// apart, each request leaves a fingerprint of its tools, system blocks and
// message blocks. The next request of the same conversation is compared against
// it: append-only growth is "stable", anything else names the first block that
// differs. Only hashes, sizes and block positions are kept, never content.

import { createHash } from "node:crypto";

const CONVERSATIONS_PER_SESSION = 6;
const SESSIONS_KEPT = 500;
// Nothing older can still be cached (longest TTL is one hour).
const KEEP_MS = 2 * 60 * 60 * 1000;
// Very long strings (screenshots) are sampled: their length plus head and tail.
// Everything else is hashed in full, so a new date inside a system prompt is seen.
const LONG_STRING_CHARS = 256 * 1024;
const SAMPLE_CHARS = 4096;
const BILLING_BLOCK = /^x-anthropic-billing-header:/;
// Top-level fields whose change drops the cache of the messages.
const SETTING_KEYS = ["thinking", "tool_choice", "effort", "speed"];

// On globalThis because Next bundles this module more than once.
const sessions = (globalThis.__prefixTracker ??= new Map());

function feed(hash, value, size) {
  if (value === null || value === undefined) return size;
  if (typeof value === "string") {
    if (value.length > LONG_STRING_CHARS) {
      hash.update(value.slice(0, SAMPLE_CHARS));
      hash.update(value.slice(-SAMPLE_CHARS));
      hash.update(`#${value.length}`);
    } else {
      hash.update(value);
    }
    hash.update("\u0000");
    return size + value.length;
  }
  if (typeof value !== "object") {
    hash.update(`${value}\u0000`);
    return size;
  }
  if (Array.isArray(value)) {
    hash.update(`[${value.length}`);
    for (const item of value) size = feed(hash, item, size);
    return size;
  }
  for (const key of Object.keys(value)) {
    // Cache markers move on every request and are not part of the content.
    if (key === "cache_control") continue;
    hash.update(`${key}:`);
    size = feed(hash, value[key], size);
  }
  hash.update("}");
  return size;
}

function part(at, value) {
  const hash = createHash("sha1");
  const n = feed(hash, value, 0);
  return { at, h: hash.digest("base64url").slice(0, 12), n };
}

function settingsOf(body) {
  const { block_binding: _binding, ...thinking } = body.thinking || {};
  return {
    thinking: JSON.stringify(thinking),
    tool_choice: JSON.stringify(body.tool_choice ?? null),
    effort: body.output_config?.effort ?? body.reasoning_effort ?? body.reasoning?.effort ?? null,
    // Fast and standard requests do not share a cache.
    speed: body.speed ?? null,
  };
}

export function fingerprint(body) {
  const head = [];
  (Array.isArray(body.tools) ? body.tools : []).forEach((tool, i) => {
    head.push(part(`tools[${i}]:${tool?.name || tool?.function?.name || tool?.type || "?"}`, tool));
  });
  const system = Array.isArray(body.system) ? body.system : body.system ? [body.system] : [];
  system.forEach((block, i) => {
    if (typeof block?.text === "string" && BILLING_BLOCK.test(block.text)) return;
    head.push(part(`system[${i}]`, block));
  });
  const parts = [...head];
  const messages = Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : [];
  messages.forEach((msg, i) => {
    // A plain prompt is a block while it carries the cache marker and a string later on.
    const content = Array.isArray(msg?.content) ? msg.content
      : [typeof msg?.content === "string" ? { type: "text", text: msg.content } : msg?.content ?? msg];
    content.forEach((block, j) => {
      parts.push(part(`messages[${i}].${msg?.role || msg?.type || "?"}[${j}]${block?.type ? `:${block.type}` : ""}`, block));
    });
    if (msg?.tool_calls) parts.push(part(`messages[${i}].${msg.role}.tool_calls`, msg.tool_calls));
  });
  return { parts, headParts: head.length };
}

// Leading parts two requests have in common, inside the head (tools, system).
function headCommon(conv, parts, headParts) {
  const max = Math.min(conv.headParts, headParts);
  let i = 0;
  while (i < max && conv.parts[i].h === parts[i].h) i++;
  return i;
}

// Leading message parts two requests have in common.
function messagesCommon(conv, parts, headParts) {
  const a = conv.parts;
  let i = 0;
  while (conv.headParts + i < a.length && headParts + i < parts.length && a[conv.headParts + i].h === parts[headParts + i].h) i++;
  return i;
}

// A request whose first message block differs from every known conversation is
// either a new conversation or the same one with an edited first block. The
// second case still shares most of its later blocks.
function sharesMessages(conv, parts, from) {
  const known = new Set();
  for (let i = conv.headParts; i < conv.parts.length; i++) known.add(conv.parts[i].h);
  let shared = 0;
  for (let i = from; i < parts.length; i++) if (known.has(parts[i].h)) shared++;
  const smaller = Math.min(conv.parts.length - conv.headParts, parts.length - from);
  return shared >= Math.max(2, 0.3 * smaller);
}

function firstMessageParts(parts, headParts) {
  let n = 0;
  while (headParts + n < parts.length && parts[headParts + n].at.startsWith("messages[0].")) n++;
  return n;
}

function prune(now) {
  for (const [id, entry] of sessions) {
    if (now - entry.at > KEEP_MS) sessions.delete(id);
    else break;
  }
  while (sessions.size > SESSIONS_KEPT) sessions.delete(sessions.keys().next().value);
}

/**
 * Compare this request with the previous one of the same conversation and
 * remember it. Never changes the body, never throws.
 *   new       no earlier request of this conversation is known
 *   stable    the earlier request is a prefix of this one
 *   head      tools or system prompt differ from the earlier request
 *   diverged  a message block of the earlier request differs or is gone
 * @returns {null | {kind: "new"|"stable"|"head"|"diverged", idleMs: number|null}}
 */
export function trackPrefix({ sessionId, body, model = null, connectionId = null, now = Date.now() }) {
  try {
    if (!sessionId || !body) return null;
    const { parts, headParts } = fingerprint(body);
    if (parts.length === headParts) return null;
    const settings = settingsOf(body);
    const entry = sessions.get(sessionId) || { at: now, conversations: [] };
    sessions.delete(sessionId);
    entry.at = now;
    sessions.set(sessionId, entry);
    entry.conversations = entry.conversations.filter((c) => now - c.at <= KEEP_MS);

    // The conversation this request continues: the one sharing most leading messages.
    let best = null;
    for (const conv of entry.conversations) {
      if (conv.model !== model) continue;
      const head = headCommon(conv, parts, headParts);
      const cand = { conv, head, headEqual: head === conv.headParts && head === headParts, msgs: messagesCommon(conv, parts, headParts) };
      const better = !best
        || cand.msgs > best.msgs
        || (cand.msgs === best.msgs && (cand.headEqual !== best.headEqual ? cand.headEqual : conv.at > best.conv.at));
      if (better) best = cand;
    }
    // A difference inside the first message: an edit of that message only if the
    // later messages are still shared, otherwise another conversation that starts
    // with the same blocks (the instructions a client puts in front of every task).
    if (best && best.msgs < firstMessageParts(parts, headParts) && !sharesMessages(best.conv, parts, headParts + best.msgs)) best = null;

    const current = { id: best ? best.conv.id : `c${(entry.seq = (entry.seq || 0) + 1)}`, model, parts, headParts, settings, connectionId, at: now };
    let result;
    if (!best) {
      result = { kind: "new", idleMs: null, parts: parts.length };
      entry.conversations.push(current);
    } else {
      const prev = best.conv;
      const prevMessages = prev.parts.length - prev.headParts;
      result = { kind: "stable", idleMs: now - prev.at, parts: parts.length };
      if (!best.headEqual) {
        const before = prev.parts[best.head];
        const after = parts[best.head];
        Object.assign(result, {
          kind: "head",
          where: (best.head < headParts ? after?.at : null) || (best.head < prev.headParts ? before?.at : null) || "system",
        });
      } else if (best.msgs < prevMessages) {
        const before = prev.parts[prev.headParts + best.msgs];
        const after = parts[headParts + best.msgs];
        Object.assign(result, {
          kind: "diverged",
          where: before.at,
          sizeBefore: before.n,
          sizeNow: after?.n ?? null,
          matched: best.msgs,
          messagesBefore: prevMessages,
        });
      }
      if (result.kind === "stable" && parts.length > prev.parts.length) {
        result.previousCachedPrefix = prev.usage?.cachedPrefix ?? null;
      }
      result.settingsChanged = SETTING_KEYS.filter((key) => prev.settings[key] !== settings[key]);
      result.connectionChanged = !!(prev.connectionId && connectionId && prev.connectionId !== connectionId);
      // Append-only growth replaces the earlier fingerprint. Anything else may be a
      // second branch (fork, side request), so both stay known.
      if (result.kind === "stable") entry.conversations.splice(entry.conversations.indexOf(prev), 1);
      entry.conversations.push(current);
    }
    if (entry.conversations.length > CONVERSATIONS_PER_SESSION) entry.conversations.shift();
    prune(now);
    // Same id for as long as requests continue one conversation, edits included.
    // A small reference shared only with this fingerprint. A concurrent or
    // branched request must not overwrite another conversation's token count.
    current.usage = {};
    result.usage = current.usage;
    result.conversationId = current.id;
    return result;
  } catch {
    return null;
  }
}

const TTL_MS = { claude: 60 * 60 * 1000 };
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const GROWTH_READ_RATIO = 0.5;

/**
 * Reason for a large cache write, from the comparison above.
 *   new       first request of a conversation
 *   growth    prefix read from the cache, a large new part written
 *   expired   the pause was longer than the cache lives
 *   head      tools or system prompt changed
 *   edit      an earlier message changed (client cleared, compacted or rewrote it)
 *   account   prefix unchanged, served by another account
 *   settings  prefix unchanged, thinking / tool_choice / effort changed
 *   provider  nothing changed on our side
 *   unknown   no comparison available
 */
export function rewriteCause(info, provider = null, usage = null) {
  if (!info) return { cause: "unknown" };
  if (info.kind === "new") return { cause: "new" };
  // The earlier request was read from the cache and only the new part was written:
  // one large tool result or pasted file, not a rewrite.
  if (info.kind === "stable" && usage) {
    const reused = info.previousCachedPrefix > 0 && usage.read >= info.previousCachedPrefix;
    if (reused || usage.read >= GROWTH_READ_RATIO * (usage.prompt || 1)) return { cause: "growth", idleMs: info.idleMs };
  }
  const ttl = TTL_MS[provider] || DEFAULT_TTL_MS;
  if (info.idleMs != null && info.idleMs > ttl) return { cause: "expired", idleMs: info.idleMs };
  if (info.kind === "head") return { cause: "head", where: info.where, idleMs: info.idleMs };
  if (info.kind === "diverged") {
    return { cause: "edit", where: info.where, sizeBefore: info.sizeBefore, sizeNow: info.sizeNow, idleMs: info.idleMs };
  }
  if (info.connectionChanged) return { cause: "account", idleMs: info.idleMs };
  if (info.settingsChanged?.length) return { cause: "settings", where: info.settingsChanged.join(","), idleMs: info.idleMs };
  return { cause: "provider", idleMs: info.idleMs };
}

export function resetPrefixTracker() {
  sessions.clear();
}
