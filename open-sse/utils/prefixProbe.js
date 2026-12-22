// Prompt-cache prefix probe (diagnostics, off by default).
//
// Anthropic caches a byte-exact prefix. When a client's cache-read rate is low,
// the question is WHERE consecutive requests of one conversation start to
// differ. This records, per conversation, a fingerprint of each request's
// system / tools / message blocks and logs the first divergence against the
// previous request. Only hashes and block positions are logged - no content.
//
// Enable with PREFIX_PROBE=1 (optionally PREFIX_PROBE_CLIENTS=cursor,claude).

import { createHash } from "node:crypto";

// Raw blocks of the previous request are kept to explain a divergence; bodies
// reach ~1 MB, so the number of tracked conversations stays small.
const MAX_CONVERSATIONS = 24;
const state = (globalThis.__prefixProbe ??= new Map());

function enabledFor(clientTool) {
  if (process.env.PREFIX_PROBE !== "1") return false;
  const only = (process.env.PREFIX_PROBE_CLIENTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return !only.length || only.includes(String(clientTool || ""));
}

const BILLING_RE = /^x-anthropic-billing-header:/;

function stripMarkers(value) {
  return JSON.stringify(value, (k, v) => (k === "cache_control" ? undefined : v));
}

function h(value) {
  return createHash("sha256").update(stripMarkers(value)).digest("hex").slice(0, 10);
}

// Stable per-conversation key from the request itself: the first user turn
// identifies a conversation; per-connection session ids mix parallel chats.
export function conversationKeyFor(body) {
  const first = (body?.messages || []).find((m) => m?.role === "user");
  if (!first) return null;
  return createHash("sha256").update(stripMarkers(first.content)).digest("hex").slice(0, 12);
}

// What differs inside one block (lengths and the first differing offset),
// without content: tells "Cursor rewrote an old tool_result" from "we did".
function blockDetail(prevBlock, nextBlock) {
  if (!prevBlock || !nextBlock) return null;
  const a = stripMarkers(prevBlock);
  const b = stripMarkers(nextBlock);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  // Name of the last JSON key that opens before the first differing byte.
  const keyAt = (s) => {
    const head = s.slice(0, i);
    const all = [...head.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)":/g)];
    return all.length ? all[all.length - 1][1] : "?";
  };
  return { lenBefore: a.length, lenNow: b.length, firstDiffAt: i, field: keyAt(a) };
}

function fingerprint(body) {
  const system = (Array.isArray(body.system) ? body.system : body.system ? [body.system] : [])
    .filter((b) => !(typeof b?.text === "string" && BILLING_RE.test(b.text)));
  const parts = [];
  system.forEach((b, i) => parts.push({ at: `system[${i}]`, h: h(b), raw: b }));
  (body.tools || []).forEach((t, i) => parts.push({ at: `tools[${i}]${t?.name ? ":" + t.name : ""}`, h: h(t), raw: t }));
  (body.messages || []).forEach((m, i) => {
    const content = Array.isArray(m?.content) ? m.content : [m?.content];
    content.forEach((c, j) => parts.push({ at: `messages[${i}].${m?.role}[${j}]${c?.type ? ":" + c.type : ""}`, h: h(c), raw: c }));
  });
  return parts;
}

// Keep only hashes in the store; raw blocks are needed for one comparison only.
function slim(parts) {
  return parts.map(({ at, h: hash }) => ({ at, h: hash }));
}

/**
 * @returns {null | {conversation, prevParts, parts, divergeAt, divergedBlock}}
 */
export function probePrefix({ body, clientTool, conversationId, log }) {
  try {
    if (!enabledFor(clientTool) || !body) return null;
    const key = conversationKeyFor(body) || conversationId;
    if (!key) return null;
    const parts = fingerprint(body);
    const prev = state.get(key);
    state.delete(key);
    state.set(key, { parts: slim(parts), raw: parts.map((p) => p.raw) });
    if (state.size > MAX_CONVERSATIONS) state.delete(state.keys().next().value);
    if (!prev) return null;

    const pp = prev.parts;
    let i = 0;
    while (i < pp.length && i < parts.length && pp[i].h === parts[i].h && pp[i].at === parts[i].at) i++;
    const grewOnly = i === pp.length;
    const detail = grewOnly ? null : blockDetail(prev.raw[i], parts[i]?.raw);
    const result = {
      conversation: String(key).slice(0, 12),
      prevParts: pp.length,
      parts: parts.length,
      divergeAt: grewOnly ? null : i,
      divergedBlock: grewOnly ? null : { before: pp[i]?.at || "-", now: parts[i]?.at || "-" },
      detail,
    };
    // For a tools divergence: is it the same set in another order, or a changed set?
    let toolSet = "";
    if (!grewOnly && String(pp[i]?.at || "").startsWith("tools[")) {
      const names = (list) => list.filter((p) => p.at.startsWith("tools[")).map((p) => p.at.split(":")[1] || "").sort().join(",");
      const sameSet = names(pp) === names(parts);
      toolSet = sameSet ? " toolset=same-order-changed" : " toolset=CHANGED";
    }
    const extra = (detail ? ` len ${detail.lenBefore}->${detail.lenNow} firstDiff@${detail.firstDiffAt} field=${detail.field}` : "") + toolSet;
    const line = grewOnly
      ? `${clientTool} conv=${result.conversation} prefix stable (${pp.length} -> ${parts.length} blocks)`
      : `${clientTool} conv=${result.conversation} prefix DIVERGES at block ${i}/${pp.length}: was ${result.divergedBlock.before} now ${result.divergedBlock.now}${extra}`;
    log?.info?.("PREFIX", line);
    return result;
  } catch {
    return null;
  }
}
