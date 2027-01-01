// Message threads towards Anthropic.
//
// Every turn of an agent uploads the whole conversation again, and Anthropic checks,
// decodes and tokenizes all of it before the first token (14 s for 70 MB of
// screenshots). With a thread the API keeps the conversation for a while and a
// request carries only the new messages plus the id of the last answer.
// https://platform.claude.com/docs/en/build-with-claude/message-threads
//
// The router stays the source of truth. A request continues a thread only if its
// history is exactly what was sent last time plus the answer that came back.
// Everything else, and every refusal by the API, goes out in full as before.
// Only hashes and ids are kept here, never content.

import { ROLE, CLAUDE_BLOCK } from "../translator/schema/index.js";
import { HTTP_STATUS } from "../config/runtimeConfig.js";
import { ANTHROPIC_BETA_MESSAGE_EFFORT } from "../providers/shared.js";
import { supportsPerMessageEffort } from "../translator/formats/claude.js";
import { answerKey, observeAnswer } from "../utils/claudeStreamObserver.js";
import { cloneJson, hashJson, textSize } from "../utils/sharedJson.js";

const BETA = "message-threads-2026-08-12";
const BETA_HEADER = "Anthropic-Beta";
const ROUTING_HINT = "anthropic-routing-hint";
const CACHE_CONTROL = { type: "ephemeral", ttl: "1h" };
// Changes per request or version, but not what the model reads.
const BILLING_BLOCK = /^x-anthropic-billing-header:/;
// Below this size the upload and the checks take no noticeable time.
const MIN_CHARS = 500 * 1000;
const MAX_BREAKPOINTS = 4;
// The API keeps a thread for about 5 minutes after its last use, at most for one hour.
// Asking for one that is gone costs less than a second.
const KEEP_MS = 60 * 60 * 1000;
const PAUSE_MS = 30 * 60 * 1000;
const TURNS_KEPT = 2000;
const CONVERSATIONS_KEPT = 300;
// Values a thread keeps from its first request. Another value needs a new thread.
const FIXED = ["model", "tool_choice", "thinking", "mcp_servers", "context_management", "output_config", "container", "cache_control", "speed"];
const UNSUPPORTED = ["thread", "compaction", "fallbacks", "container", "mcp_servers"];
const CLEAR_THINKING = "clear_thinking_20251015";
// Answers the API does not keep, or must not be continued.
const NOT_CONTINUED = new Set(["refusal", "max_tokens", "compaction", "schema_enforcement_failed"]);
const REFUSED = new Set([HTTP_STATUS.BAD_REQUEST, HTTP_STATUS.NOT_FOUND, 413, 422]);

// On globalThis because Next bundles this module more than once.
const g = (globalThis.__upstreamThreads ??= { turns: new Map(), pausedUntil: new Map(), seen: new Map() });
g.seen ??= new Map();

export const upstreamThreadsEnabled = () => process.env.UPSTREAM_THREADS !== "off";

// Why a request cannot use a thread, or null.
function unsupportedBecause(body) {
  const key = UNSUPPORTED.find((name) => body[name] !== undefined);
  if (key) return key;
  const edit = (body.context_management?.edits || []).find((entry) => entry?.type !== CLEAR_THINKING || entry.keep !== "all");
  return edit ? `context edit ${edit.type}` : null;
}

const countMarkers = (blocks) => (Array.isArray(blocks) ? blocks.filter((block) => block?.cache_control).length : 0);

// The new messages with a breakpoint at both ends: the first one is close enough to the
// previous turn to read its cache entry (the API looks back 20 blocks), the last one is
// where the next turn continues.
function newMessages(body, from) {
  const messages = cloneJson(body.messages.slice(from));
  for (const msg of messages) {
    if (msg.role === ROLE.USER && typeof msg.content === "string") msg.content = [{ type: CLAUDE_BLOCK.TEXT, text: msg.content }];
  }
  const blocks = messages.flatMap((msg) => (msg.role === ROLE.USER ? msg.content : []));
  let free = MAX_BREAKPOINTS - countMarkers(body.system) - countMarkers(body.tools) - messages.reduce((sum, msg) => sum + countMarkers(msg.content), 0);
  for (const block of new Set([blocks.at(-1), blocks[0]])) {
    if (!block || block.cache_control || free < 1) continue;
    block.cache_control = { ...CACHE_CONTROL };
    free -= 1;
  }
  return messages;
}

// Clients send a plain prompt as a text block while it carries the cache marker, and as
// a string from the next request on. Both are the same to the API.
const sameForm = (msg) => (typeof msg?.content === "string" ? { ...msg, content: [{ type: CLAUDE_BLOCK.TEXT, text: msg.content }] } : msg);

// The API wants the same set of betas on every request of a thread. The one for an effort
// inside messages[] is in it from the start: a changed effort or a compact needs it later.
function threadBetas(headers, model) {
  const flags = (headers[BETA_HEADER] || "").split(",").map((flag) => flag.trim()).filter((flag) => flag && flag !== BETA);
  if (supportsPerMessageEffort(model, "claude")) flags.push(ANTHROPIC_BETA_MESSAGE_EFFORT);
  return [...new Set(flags)];
}

const betaHeader = (betas) => ({ [BETA_HEADER]: [...betas, BETA].join(",") });

// "+added -missing", empty for the same set.
function betaChanges(from, to) {
  const added = to.filter((flag) => !from.includes(flag)).map((flag) => `+${flag}`);
  const missing = from.filter((flag) => !to.includes(flag)).map((flag) => `-${flag}`);
  return [...added, ...missing].join(" ");
}

// Hash of everything up to each message, in order.
function runningHashes(head, messages) {
  let sum = head;
  return messages.map((msg) => (sum = hashJson(sum, sameForm(msg))));
}

// Why a conversation is sent in full instead of continuing, for the log.
function startsOverBecause(known, { head, sums }, conversation) {
  if (!known) return `first request of conversation ${conversation.slice(0, 6)}`;
  const changed = Object.keys(head).filter((name) => head[name] !== known.head[name]);
  if (changed.length) return `${changed.join(", ")} changed`;
  const at = known.sums.findIndex((sum, i) => sum !== sums[i]);
  if (at !== -1) return at < sums.length ? `messages[${at}] of ${known.sums.length} changed` : "history is shorter";
  if (sums.length === known.sums.length) return "same request again";
  return known.answered ? "answer came back changed" : "last answer was not complete";
}

function note(conversation, entry) {
  g.seen.delete(conversation);
  g.seen.set(conversation, entry);
  if (g.seen.size > CONVERSATIONS_KEPT) g.seen.delete(g.seen.keys().next().value);
}

/**
 * How to send `body`: as a new thread or as the next turn of a known one, with the
 * headers that differ. Returns null when the request has to go out as it is.
 * `closing`: nothing follows this request, the client starts over after it (compact).
 */
export function planThread({ body, headers, connectionId, now = Date.now(), replay = false, closing = false, onSkip = null }) {
  const scope = `${connectionId}|${body?.model}`;
  if (!connectionId || !body?.messages?.length || textSize(body.messages) < MIN_CHARS) return null;
  const skipped = now < (g.pausedUntil.get(scope) || 0) ? "paused after a refusal" : unsupportedBecause(body);
  if (skipped) {
    onSkip?.(skipped);
    return null;
  }
  const betas = threadBetas(headers, body.model);
  const system = Array.isArray(body.system) ? body.system.filter((block) => !BILLING_BLOCK.test(block?.text || "")) : body.system ?? null;
  const head = {
    ...Object.fromEntries(FIXED.map((key) => [key, hashJson(body[key] ?? null)])),
    system: hashJson(system),
    tools: hashJson(body.tools ?? null),
  };
  const sums = runningHashes(hashJson(connectionId, head), body.messages);
  const conversation = hashJson(scope, sameForm(body.messages[0]));
  const seen = { head, sums, answered: false };
  const plan = { kind: "create", key: sums.at(-1), scope, seen, betas, total: body.messages.length, headers: betaHeader(betas) };
  const create = (reason) => ({ ...plan, reason: replay ? null : reason, body: { ...body, thread: { type: "create" } } });

  const answerAt = body.messages.findLastIndex((msg) => msg?.role === ROLE.ASSISTANT);
  const turnKey = answerAt > 0 && answerAt < body.messages.length - 1 ? sums[answerAt - 1] : null;
  const turn = turnKey && !replay ? g.turns.get(turnKey) : null;
  const expired = !!turn && now - turn.at > KEEP_MS;
  const usable = turn && !expired && turn.answer === answerKey(body.messages[answerAt].content);
  // Each answer can be continued once. Claude Code asks for a recap in between, with other
  // betas: that request must leave the thread to the next real turn. A compact comes with
  // other betas too, but nothing follows it, so it continues with those of the thread.
  const otherBetas = usable && !closing ? betaChanges(turn.betas, betas) : "";
  if (otherBetas) return create(`other betas than the thread (${otherBetas})`);
  const known = g.seen.get(conversation);
  note(conversation, seen);
  if (!usable) return create(expired ? "thread expired" : startsOverBecause(known, seen, conversation));

  g.turns.delete(turnKey);
  const { system: _system, tools: _tools, ...rest } = body;
  return {
    ...plan,
    betas: turn.betas,
    headers: { ...betaHeader(turn.betas), ...(turn.hint ? { [ROUTING_HINT]: turn.hint } : {}) },
    kind: "continue",
    sent: body.messages.length - answerAt - 1,
    body: { ...rest, messages: newMessages(body, answerAt + 1), thread: { type: "continue", previous_message_id: turn.id } },
  };
}

/** Remembers the answer to a planned request. The response keeps its bytes. */
export function followThread(plan, response) {
  const hint = response.headers?.get?.(ROUTING_HINT) || null;
  return observeAnswer(response, ({ id, stopReason, content }) => {
    if (NOT_CONTINUED.has(stopReason)) return;
    plan.seen.answered = true;
    g.turns.delete(plan.key);
    g.turns.set(plan.key, { id, answer: answerKey(content), hint, betas: plan.betas, at: Date.now() });
    if (g.turns.size > TURNS_KEPT) g.turns.delete(g.turns.keys().next().value);
  });
}

/**
 * What to do when a planned request failed. The API answers these errors before the
 * model runs, so sending the request again costs nothing.
 *   "replay"  the thread is gone: send the full conversation as a new thread
 *   "plain"   send the full conversation without a thread
 *   null      the error has nothing to do with the thread
 */
export async function threadRefusal(plan, response) {
  if (!REFUSED.has(response.status)) return null;
  const error = await response.clone().json().then((data) => data?.error, () => null);
  const code = error?.details?.error_code || "";
  // An unknown beta counts as well: a thread request has one or two more than the plain one.
  const aboutThread = code.startsWith("thread_") || /\bthread\b|message-threads|anthropic-beta/i.test(error?.message || "");
  if (plan.kind === "continue") {
    return { action: code === "thread_not_found" ? "replay" : "plain", reason: code || `HTTP ${response.status}` };
  }
  if (!aboutThread) return null;
  // Not available for this account and model: do not ask every time.
  g.pausedUntil.set(plan.scope, Date.now() + PAUSE_MS);
  return { action: "plain", reason: code || `HTTP ${response.status}` };
}

// For the hand-over between two containers.
export const upstreamThreadStore = {
  entries: () => g.turns.entries(),
  add(key, { id, answer, hint, betas, at }) {
    if (g.turns.has(key) || typeof id !== "string" || typeof answer !== "string" || !Array.isArray(betas)) return false;
    g.turns.set(key, { id, answer, hint: hint || null, betas, at: Number(at) || 0 });
    return true;
  },
};

export function resetUpstreamThreads() {
  g.turns.clear();
  g.pausedUntil.clear();
  g.seen.clear();
}
