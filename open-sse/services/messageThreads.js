// Message threads towards the client.
//
// Claude Code can send only the new messages of a turn if the endpoint keeps the
// conversation (`thread` field, beta message-threads-2026-08-12). The router does
// that here, for every provider behind it: it puts the full request together again
// before anything else looks at it. A screenshot-heavy session then uploads some
// kilobytes per turn instead of 70 MB.
//
// Conversations are kept in memory only, for one hour after their last use and up to
// a fixed size. If one is gone, the client gets `thread_not_found` and sends the full
// conversation once more, exactly as it does with Anthropic's own API.

import { createHash } from "node:crypto";
import { ROLE } from "../translator/schema/index.js";
import { HTTP_STATUS } from "../config/runtimeConfig.js";
import { observeAnswer } from "../utils/claudeStreamObserver.js";
import { cloneJson, textSize } from "../utils/sharedJson.js";

const BETA = "message-threads-2026-08-12";
const BETA_HEADER = "anthropic-beta";
const KEEP_MS = 60 * 60 * 1000;
const MAX_BYTES = 1000 * 1000 * 1000;
// A client may repeat its last request, so the turn before the newest stays known.
const TURNS_PER_THREAD = 2;
// Answers that end in the middle of something, or must not be continued.
const NOT_CONTINUED = new Set(["refusal", "max_tokens"]);
// Made up by a translator from the current time: not unique enough to name a thread.
const TIMESTAMP_ID = /^msg_\d{13}$/;

// On globalThis because Next bundles this module more than once.
const g = (globalThis.__messageThreads ??= { turns: new Map(), threads: new Map(), bytes: 0 });

export const messageThreadsEnabled = () => process.env.MESSAGE_THREADS !== "off";

const ownerOf = (apiKey) => createHash("sha256").update(String(apiKey || "")).digest("base64url").slice(0, 22);

function errorResponse(status, type, message, code) {
  const error = { type, message, ...(code ? { details: { error_code: code } } : {}) };
  return new Response(JSON.stringify({ type: "error", error }), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}

function dropThread(thread) {
  g.threads.delete(thread.id);
  g.bytes -= thread.bytes;
  for (const key of thread.turns) g.turns.delete(key);
}

function prune(now) {
  for (const thread of g.threads.values()) {
    if (now - thread.at <= KEEP_MS && g.bytes <= MAX_BYTES) break;
    dropThread(thread);
  }
}

// Markers point at the end of the request they came with. The router sets its own.
function withoutMarkers(messages) {
  for (const msg of messages) {
    if (!Array.isArray(msg?.content)) continue;
    for (const block of msg.content) if (block?.cache_control) delete block.cache_control;
  }
  return messages;
}

function remember({ owner, thread, system, tools, messages }, answer, now) {
  const key = `${owner}:${answer.id}`;
  const full = [...withoutMarkers(messages), { role: ROLE.ASSISTANT, content: answer.content }];
  const bytes = textSize(full) + textSize(system) + textSize(tools);
  const current = thread && g.threads.get(thread.id) === thread ? thread : { id: key, turns: [], bytes: 0 };
  g.bytes += bytes - current.bytes;
  Object.assign(current, { bytes, at: now });
  current.turns.push(key);
  while (current.turns.length > TURNS_PER_THREAD) g.turns.delete(current.turns.shift());
  g.turns.set(key, { thread: current, system, tools, messages: full });
  // Most recently used last, so the oldest conversation is forgotten first.
  g.threads.delete(current.id);
  g.threads.set(current.id, current);
  prune(now);
}

/**
 * Resolves the `thread` field of a Messages request.
 * @returns {null | { response: Response } | { body: object, headers: Headers, sent: number, follow: (response: Response) => Response }}
 *   null when the request has nothing to do with threads
 */
export function openMessageThread({ body, headers, apiKey, now = Date.now() }) {
  const { thread, ...request } = body || {};
  const type = thread?.type;
  if (type !== "create" && type !== "continue") return null;
  if (!Array.isArray(request.messages)) return null;

  const owner = ownerOf(apiKey);
  let turn = null;
  if (type === "continue") {
    turn = g.turns.get(`${owner}:${thread.previous_message_id}`);
    if (!turn || now - turn.thread.at > KEEP_MS) {
      return { response: errorResponse(HTTP_STATUS.NOT_FOUND, "not_found_error", "thread: the conversation is no longer available, send it in full", "thread_not_found") };
    }
    request.messages = [...turn.messages, ...request.messages];
    request.system ??= turn.system;
    request.tools ??= turn.tools;
    if (request.system === undefined) delete request.system;
    if (request.tools === undefined) delete request.tools;
  }

  const upstreamHeaders = new Headers(headers);
  const betas = (upstreamHeaders.get(BETA_HEADER) || "").split(",").map((flag) => flag.trim()).filter((flag) => flag && flag !== BETA);
  if (betas.length) upstreamHeaders.set(BETA_HEADER, betas.join(","));
  else upstreamHeaders.delete(BETA_HEADER);
  // Routing by size must see the conversation, not the few new messages.
  upstreamHeaders.set("content-length", String(textSize(request)));

  const kept = { owner, thread: turn?.thread || null, system: request.system, tools: request.tools, messages: request.messages };
  return {
    // Later steps change the request in place. The conversation kept here must not notice.
    body: cloneJson(request),
    headers: upstreamHeaders,
    type,
    sent: body.messages.length,
    follow: (response) => observeAnswer(response, (answer) => {
      if (NOT_CONTINUED.has(answer.stopReason) || TIMESTAMP_ID.test(answer.id)) return;
      remember(kept, answer, Date.now());
    }),
  };
}

export function messageThreadStats() {
  return { threads: g.threads.size, turns: g.turns.size, bytes: g.bytes };
}

export function resetMessageThreads() {
  g.turns.clear();
  g.threads.clear();
  g.bytes = 0;
}
