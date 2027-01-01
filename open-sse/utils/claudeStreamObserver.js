// Reads along while a Messages stream passes through and puts the answer together.
// The bytes are forwarded untouched, whatever happens in here.

import { CLAUDE_BLOCK, CLAUDE_DELTA, CLAUDE_EVENT } from "../translator/schema/index.js";
import { hashJson } from "./sharedJson.js";

const STATUS_OK = 200;

function applyDelta(entry, delta) {
  const { block } = entry;
  switch (delta?.type) {
    case CLAUDE_DELTA.TEXT:
      block.text = (block.text || "") + (delta.text || "");
      return true;
    case CLAUDE_DELTA.THINKING:
      block.thinking = (block.thinking || "") + (delta.thinking || "");
      return true;
    case CLAUDE_DELTA.SIGNATURE:
      block.signature = (block.signature || "") + (delta.signature || "");
      return true;
    case CLAUDE_DELTA.INPUT_JSON:
      entry.json += delta.partial_json || "";
      return true;
    case CLAUDE_DELTA.CITATIONS:
      if (delta.citation) (block.citations ||= []).push(delta.citation);
      return true;
    default:
      return false;
  }
}

/**
 * Collects one answer from Messages events.
 * `result()` is null unless the answer is complete and every part of it was understood:
 * a half-known answer must never be continued.
 */
export function createAnswerCollector() {
  let id = null;
  let stopReason = null;
  let finished = false;
  let intact = true;
  const entries = [];

  const close = (entry) => {
    if (!entry || entry.closed) return;
    entry.closed = true;
    if (!entry.json) return;
    try {
      entry.block.input = JSON.parse(entry.json);
    } catch {
      intact = false;
    }
  };

  return {
    event(ev) {
      switch (ev?.type) {
        case CLAUDE_EVENT.MESSAGE_START:
          if (id) intact = false;
          id = ev.message?.id || null;
          for (const block of ev.message?.content || []) entries.push({ block: { ...block }, json: "", closed: true });
          break;
        case CLAUDE_EVENT.CONTENT_BLOCK_START:
          entries[ev.index] = { block: { ...ev.content_block }, json: "", closed: false };
          break;
        case CLAUDE_EVENT.CONTENT_BLOCK_DELTA:
          if (!entries[ev.index] || !applyDelta(entries[ev.index], ev.delta)) intact = false;
          break;
        case CLAUDE_EVENT.CONTENT_BLOCK_STOP:
          close(entries[ev.index]);
          break;
        case CLAUDE_EVENT.MESSAGE_DELTA:
          stopReason = ev.delta?.stop_reason ?? stopReason;
          break;
        case CLAUDE_EVENT.MESSAGE_STOP:
          finished = true;
          break;
        case CLAUDE_EVENT.ERROR:
          intact = false;
          break;
        default:
          break;
      }
    },
    result() {
      const blocks = entries.filter(Boolean);
      if (!id || !finished || !intact || !stopReason || blocks.some((entry) => !entry.closed)) return null;
      return { id, stopReason, content: blocks.map((entry) => entry.block) };
    },
  };
}

function createEventParser(onEvent) {
  const decoder = new TextDecoder();
  let pending = "";
  return (chunk) => {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data && data !== "[DONE]") onEvent(JSON.parse(data));
    }
  };
}

function answerFromJson(message) {
  if (message?.type !== "message" || !message.id || !message.stop_reason || !Array.isArray(message.content)) return null;
  return { id: message.id, stopReason: message.stop_reason, content: message.content };
}

/**
 * Response with the same status, headers and bytes. `onAnswer` gets the complete answer
 * (`{ id, stopReason, content }`) before the last event reaches the reader, so the next
 * request can already rely on it. It is not called for errors and cut-off answers.
 */
export function observeAnswer(response, onAnswer) {
  if (response?.status !== STATUS_OK || !response.body) return response;
  const type = response.headers.get("content-type")?.toLowerCase() || "";
  const init = { status: response.status, statusText: response.statusText, headers: response.headers };

  if (type.includes("application/json")) {
    const parts = [];
    return new Response(response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        parts.push(chunk);
        controller.enqueue(chunk);
      },
      flush() {
        try {
          const answer = answerFromJson(JSON.parse(Buffer.concat(parts).toString("utf8")));
          if (answer) onAnswer(answer);
        } catch { /* not a message */ }
      },
    })), init);
  }
  if (!type.includes("text/event-stream")) return response;

  const collector = createAnswerCollector();
  let done = false;
  const read = createEventParser((ev) => {
    collector.event(ev);
    if (ev?.type !== CLAUDE_EVENT.MESSAGE_STOP) return;
    done = true;
    const answer = collector.result();
    if (answer) onAnswer(answer);
  });
  return new Response(response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      if (!done) {
        try { read(chunk); } catch { done = true; }
      }
      controller.enqueue(chunk);
    },
  })), init);
}

/**
 * Hash of an answer as the model reads it later on. Equal only if a client sends the
 * answer back complete: one that leaves the thinking out (chat format) writes a history
 * the cached prefix of a thread does not match.
 */
export function answerKey(content) {
  const blocks = typeof content === "string" ? [{ type: CLAUDE_BLOCK.TEXT, text: content }] : content;
  if (!Array.isArray(blocks)) return null;
  const parts = [];
  for (const block of blocks) {
    switch (block?.type) {
      case CLAUDE_BLOCK.TEXT:
        // Empty texts are never sent to the API.
        if (block.text?.trim()) parts.push([block.type, block.text]);
        break;
      case CLAUDE_BLOCK.THINKING:
        parts.push([block.type, block.signature || block.thinking]);
        break;
      case CLAUDE_BLOCK.REDACTED_THINKING:
        parts.push([block.type, block.data]);
        break;
      default:
        parts.push([block?.type, block?.id || block?.tool_use_id || null, block?.name || null, block?.input ?? null]);
    }
  }
  return hashJson(parts);
}
