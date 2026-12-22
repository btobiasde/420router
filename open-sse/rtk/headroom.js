import { FORMATS } from "../translator/formats.js";
import { ROLE, OPENAI_BLOCK, CLAUDE_BLOCK, COMMANDCODE_BLOCK, RESPONSES_ITEM } from "../translator/schema/index.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  HEADROOM_TOOL_OUTPUT_MAX_DEPTH,
  HEADROOM_REPLAY_TTL_MS,
  HEADROOM_REPLAY_MAX_CHARS,
  HEADROOM_REPLAY_FILE,
  HEADROOM_REPLAY_FILE_VERSION,
  HEADROOM_REPLAY_SAVE_INTERVAL_MS,
} from "./constants.js";
import { conversationKeyFor } from "../utils/prefixProbe.js";
import {
  openaiResponsesToOpenAIRequest,
  openaiToOpenAIResponsesRequest,
} from "../translator/request/openai-responses.js";

const DEFAULT_TIMEOUT_MS = 3000;

// Payloads above this size almost never compress within the router's timeout:
// measured 2026-11-21 over ~800 calls, 69-75% of payloads above 300 KB took
// longer than 3 s (median 10-16 s), so the router waited the full timeout and
// then sent the original anyway. Below 256 KB most calls finish in time.
// Skipping them saves that wait without losing savings that would have landed.
export const DEFAULT_MAX_PAYLOAD_BYTES = 256 * 1024;

function normalizeTimeout(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_TIMEOUT_MS;
}

function normalizeMaxPayload(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_MAX_PAYLOAD_BYTES;
}

export const SKIP_PAYLOAD_TOO_LARGE = "payload too large";
export const SKIP_NO_FRESH_OUTPUT = "no new tool output since the last reply";

function jsonBytes(value) {
  try {
    return new TextEncoder().encode(JSON.stringify(value) || "").length;
  } catch {
    return 0;
  }
}

function messagePayload(body) {
  if (Array.isArray(body?.messages)) return body.messages;
  if (Array.isArray(body?.input)) return body.input;
  if (Array.isArray(body?.params?.messages)) return body.params.messages;
  if (Array.isArray(body?.request?.contents)) return body.request.contents;
  if (Array.isArray(body?.contents)) return body.contents;
  const kiro = collectKiroHeadroomMessages(body);
  if (kiro) return kiro.messages;
  return null;
}

function captureSizeSnapshot(body) {
  const messages = messagePayload(body);
  const toolHistory = messages?.filter((message) =>
    message?.role === "tool"
    || message?.role === "function"
    || message?.tool_calls?.length
    || message?.type === RESPONSES_ITEM.FUNCTION_CALL_OUTPUT
    || message?.parts?.some?.((part) => part?.functionResponse || part?.functionCall)
    || message?.content?.some?.((part) => part?.type === "tool_use" || part?.type === "tool_result"
      || part?.type === COMMANDCODE_BLOCK.TOOL_CALL || part?.type === COMMANDCODE_BLOCK.TOOL_RESULT)
  ) || [];
  return {
    bodyBytes: jsonBytes(body),
    messageBytes: messages ? jsonBytes(messages) : 0,
    toolSchemaBytes: jsonBytes(body?.tools || body?.params?.tools || body?.request?.tools || []),
    toolHistoryBytes: jsonBytes(toolHistory),
  };
}

function setDiagnostic(diagnostics, reason) {
  if (diagnostics && !diagnostics.reason) diagnostics.reason = reason;
}

function scrubSensitiveUrlText(text) {
  return String(text)
    .replace(/\/\/[^/@\s]+@/g, "//")
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s)]*/g, "$1");
}

function describeFetchError(error) {
  const cause = error?.cause;
  const code = cause?.code || error?.code;
  const message = scrubSensitiveUrlText(cause?.message || error?.message || String(error));
  return code ? `${code}: ${message}` : message;
}

function buildCompressEndpoint(url) {
  try {
    const parsed = new URL(url);
    parsed.pathname = `${parsed.pathname.replace(/\/$/, "")}/v1/compress`;
    parsed.hash = "";
    return parsed.toString();
  } catch {
    const raw = String(url).replace(/#.*$/, "");
    const [base, query = ""] = raw.split("?", 2);
    const endpoint = `${base.replace(/\/$/, "")}/v1/compress`;
    return query ? `${endpoint}?${query}` : endpoint;
  }
}

function maskEndpoint(endpoint) {
  try {
    const parsed = new URL(endpoint);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return String(endpoint).replace(/\/\/[^/@\s]+@/, "//").replace(/[?#].*$/, "");
  }
}

function hasUnsafeResponsesInputForCompression(body) {
  if (!Array.isArray(body?.input)) return false;
  return body.input.some((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    return typeof item.type === "string" && item.type !== "message";
  });
}

// Project only plain tool-output leaves. Keep protocol items and structured
// payloads in their native format instead of round-tripping the conversation.
function collectToolOutputText(body, format) {
  const messages = [];
  const targets = [];
  const visit = (object, key, depth = 0) => {
    if (depth > HEADROOM_TOOL_OUTPUT_MAX_DEPTH) return;
    const value = object?.[key];
    if (typeof value === "string") {
      if (!value.trim()) return;
      try { JSON.parse(value); return; } catch { /* plain text */ }
      messages.push({ role: ROLE.TOOL, tool_call_id: `headroom-tool-${messages.length}`, content: value });
      targets.push({ object, key, text: value });
    } else if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) visit(value, i, depth + 1);
    } else if (value && typeof value === "object") {
      if (value.type && value.type !== OPENAI_BLOCK.TEXT && value.type !== RESPONSES_ITEM.INPUT_TEXT) return;
      for (const field of ["result", "output", "content", "text"]) {
        if (Object.hasOwn(value, field)) visit(value, field, depth + 1);
      }
    }
  };

  if (format === FORMATS.OPENAI_RESPONSES && hasUnsafeResponsesInputForCompression(body)) {
    for (const item of body.input) {
      if (item?.type === RESPONSES_ITEM.FUNCTION_CALL_OUTPUT) visit(item, "output");
    }
  } else if ([FORMATS.GEMINI, FORMATS.GEMINI_CLI, FORMATS.ANTIGRAVITY, FORMATS.VERTEX].includes(format)) {
    const contents = body.request?.contents || body.contents;
    if (!Array.isArray(contents)) return null;
    for (const content of contents) {
      if (!Array.isArray(content?.parts)) continue;
      for (const part of content.parts) {
        if (part?.functionResponse) visit(part.functionResponse, "response");
      }
    }
  } else {
    return null;
  }
  return { messages, targets };
}

function applyToolOutputText(projection, messages, diagnostics) {
  if (!Array.isArray(messages) || messages.length !== projection.messages.length) {
    setDiagnostic(diagnostics, "proxy response did not match tool-output count");
    return false;
  }
  const updates = [];
  for (let i = 0; i < messages.length; i++) {
    const actual = messages[i];
    if (actual?.role !== ROLE.TOOL || actual.tool_call_id !== projection.messages[i].tool_call_id
      || typeof actual.content !== "string") {
      setDiagnostic(diagnostics, "proxy response did not preserve tool-output IDs, order, roles or text");
      return false;
    }
    if (actual.content.trim() && actual.content.length < projection.targets[i].text.length) {
      updates.push({ ...projection.targets[i], text: actual.content });
    }
  }
  for (const { object, key, text } of updates) object[key] = text;
  return true;
}

// Project text leaves, never the native blocks themselves. A Claude/OpenAI
// round-trip drops documents, signed thinking and tool-result metadata.
function collectClaudeHeadroomMessages(body) {
  if (!Array.isArray(body?.messages)) return null;
  const messages = [];
  const targets = [];
  const addText = (role, object, key, extra = {}) => {
    if (typeof object?.[key] !== "string") return;
    messages.push({ role, content: object[key], ...extra });
    targets.push({ object, key });
  };
  const addContent = (role, object, key, extra = {}) => {
    if (typeof object?.[key] === "string") {
      addText(role, object, key, extra);
    } else if (Array.isArray(object?.[key])) {
      for (const block of object[key]) {
        if (block?.type === CLAUDE_BLOCK.TEXT) addText(role, block, "text", extra);
      }
    }
  };

  addContent(ROLE.SYSTEM, body, "system");
  for (const message of body.messages) {
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const toolUses = blocks.filter((block) => block?.type === CLAUDE_BLOCK.TOOL_USE);
    if (message?.role === ROLE.ASSISTANT && toolUses.length) {
      messages.push({
        role: ROLE.ASSISTANT,
        content: "",
        tool_calls: toolUses.map((block) => ({
          id: block.id,
          type: OPENAI_BLOCK.FUNCTION,
          function: { name: block.name, arguments: JSON.stringify(block.input || {}) },
        })),
      });
      targets.push(null);
    }
    addContent(message?.role, message, "content");
    for (const block of blocks) {
      if (block?.type === CLAUDE_BLOCK.TOOL_RESULT) {
        addContent(ROLE.TOOL, block, "content", { tool_call_id: block.tool_use_id });
      }
    }
  }
  return targets.some(Boolean) ? { messages, targets } : null;
}

function collectKiroHeadroomMessages(body) {
  const state = body?.conversationState;
  if (!state || typeof state !== "object") return null;

  const messages = [];
  const targets = [];

  const addTextTarget = (role, text, target, extra = {}) => {
    if (typeof text !== "string") return;
    messages.push({ role, content: text, ...extra });
    targets.push(target);
  };

  const toToolCalls = (toolUses) => {
    if (!Array.isArray(toolUses) || toolUses.length === 0) return undefined;
    const calls = toolUses.map((toolUse) => ({
      id: toolUse?.toolUseId,
      type: "function",
      function: {
        name: toolUse?.name || "",
        arguments: JSON.stringify(toolUse?.input || {}),
      },
    })).filter((call) => call.id || call.function.name);
    return calls.length > 0 ? calls : undefined;
  };

  const visit = (item) => {
    const user = item?.userInputMessage;
    if (user) {
      addTextTarget("system", user.systemInstruction, { object: user, key: "systemInstruction" });
      addTextTarget("user", user.content, { object: user, key: "content" });

      const toolResults = user.userInputMessageContext?.toolResults;
      if (Array.isArray(toolResults)) {
        for (const toolResult of toolResults) {
          const content = toolResult?.content;
          if (!Array.isArray(content)) continue;
          for (const part of content) {
            addTextTarget(
              "tool",
              part?.text,
              { object: part, key: "text" },
              toolResult?.toolUseId ? { tool_call_id: toolResult.toolUseId } : {}
            );
          }
        }
      }
      return;
    }

    const assistant = item?.assistantResponseMessage;
    if (assistant) {
      const toolCalls = toToolCalls(assistant.toolUses);
      addTextTarget(
        "assistant",
        assistant.content,
        { object: assistant, key: "content" },
        toolCalls ? { tool_calls: toolCalls } : {}
      );
    }
  };

  if (Array.isArray(state.history)) {
    for (const item of state.history) visit(item);
  }
  if (state.currentMessage) visit(state.currentMessage);

  return messages.length > 0 ? { messages, targets } : null;
}

function collectCommandCodeHeadroomMessages(body) {
  const params = body?.params;
  if (!Array.isArray(params?.messages)) return null;
  const messages = [];
  const targets = [];
  const addText = (role, object, key, extra = {}) => {
    if (typeof object?.[key] !== "string") return;
    messages.push({ role, content: object[key], ...extra });
    targets.push({ object, key });
  };

  addText(ROLE.SYSTEM, params, "system");
  for (const message of params.messages) {
    if (!Array.isArray(message?.content)) continue;
    const toolCalls = message.content.filter((part) => part?.type === COMMANDCODE_BLOCK.TOOL_CALL);
    if (message.role === ROLE.ASSISTANT && toolCalls.length) {
      messages.push({
        role: ROLE.ASSISTANT,
        content: "",
        tool_calls: toolCalls.map((part) => ({
          id: part.toolCallId,
          type: OPENAI_BLOCK.FUNCTION,
          function: { name: part.toolName, arguments: JSON.stringify(part.input ?? {}) },
        })),
      });
      // Tool metadata is context for the proxy; only native text fields are updated.
      targets.push(null);
    }
    for (const part of message.content) {
      if (part?.type === OPENAI_BLOCK.TEXT) {
        addText(message.role, part, "text");
      } else if (part?.type === COMMANDCODE_BLOCK.TOOL_RESULT && part.output?.type === OPENAI_BLOCK.TEXT) {
        addText(ROLE.TOOL, part.output, "value", { tool_call_id: part.toolCallId, name: part.toolName });
      }
    }
  }
  return messages.length > 0 ? { messages, targets } : null;
}

function textFromHeadroomMessage(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;

  const parts = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push(part);
    } else if (typeof part?.text === "string") {
      parts.push(part.text);
    }
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

function applyProjectedHeadroomMessages(projection, compressedMessages, diagnostics, label) {
  if (!Array.isArray(compressedMessages) || compressedMessages.length !== projection.messages.length) {
    setDiagnostic(diagnostics, `proxy response did not match ${label} message count`);
    return false;
  }

  const updates = [];
  for (let i = 0; i < projection.messages.length; i++) {
    const expected = projection.messages[i];
    const actual = compressedMessages[i];
    if (!actual || actual.role !== expected.role || actual.tool_call_id !== expected.tool_call_id) {
      setDiagnostic(diagnostics, `proxy response did not preserve ${label} message order`);
      return false;
    }

    const text = textFromHeadroomMessage(actual);
    if (text === null) {
      setDiagnostic(diagnostics, `proxy response missing ${label} text content`);
      return false;
    }
    if (projection.targets[i]) updates.push({ target: projection.targets[i], text });
  }

  for (const update of updates) {
    update.target.object[update.target.key] = update.text;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Cache-safe compression for Anthropic prompt caching.
//
// Anthropic caches a byte-exact prefix, and the client resends its ORIGINAL
// history every turn. Compressing a block once is therefore not enough: the
// next turn brings it back raw, the prefix no longer matches what was cached,
// and everything from that block on is written to the cache again (1.25x
// instead of 0.1x). Measured 2026-11-21: requests Headroom had rewritten
// dropped from ~99% to ~60% cache read, which cost more than it saved.
//
// So:
//   - every text leaf Headroom changed is remembered (replay) and put back
//     byte-identically on every later turn, whether or not Headroom is
//     reachable or fast enough on that turn;
//   - Headroom only works on what is new since the last assistant reply (the
//     fresh tool results); everything before it was already sent and is
//     passed as frozen_message_count, and its output there is ignored.
// The system prompt is never changed: it is shared by every conversation of
// the same client and cached across them.
//
// The replay store lives in memory and is saved to DATA_DIR (on exit and every
// few minutes), then loaded again at startup. Without that, the first turn of
// every conversation after a router restart sent raw history instead of the
// replayed text, and every conversation rewrote its whole prompt cache once.

const replay = (globalThis.__headroomReplay ??= { map: new Map(), size: 0, dirty: false });

function hashText(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 24);
}

function trimReplay() {
  for (const [k, v] of replay.map) {
    if (replay.size <= HEADROOM_REPLAY_MAX_CHARS) break;
    replay.map.delete(k);
    replay.size -= v.text.length;
  }
}

function replayGet(key) {
  const hit = replay.map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > HEADROOM_REPLAY_TTL_MS) {
    replay.map.delete(key);
    replay.size -= hit.text.length;
    replay.dirty = true;
    return null;
  }
  // A hit only slides the entry: not worth a periodic write on its own, the
  // exit save still records it.
  replay.map.delete(key);
  hit.at = Date.now();
  replay.map.set(key, hit);
  return hit.text;
}

function replaySet(key, text) {
  const old = replay.map.get(key);
  if (old) {
    replay.map.delete(key);
    replay.size -= old.text.length;
  }
  replay.map.set(key, { text, at: Date.now() });
  replay.size += text.length;
  replay.dirty = true;
  trimReplay();
}

export function resetHeadroomReplay() {
  replay.map.clear();
  replay.size = 0;
  replay.dirty = false;
}

function serializeReplay() {
  return JSON.stringify({ v: HEADROOM_REPLAY_FILE_VERSION, savedAt: Date.now(), entries: [...replay.map.entries()] });
}

// Writes the store (oldest entry first, so the LRU order survives) via a
// temp file and rename, so a crash mid-write never leaves a broken file.
export function saveHeadroomReplay(file) {
  if (!file) return false;
  try {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, serializeReplay());
    fs.renameSync(tmp, file);
    replay.dirty = false;
    return true;
  } catch (error) {
    console.warn(`[HEADROOM] replay store not saved: ${error.message}`);
    return false;
  }
}

async function saveHeadroomReplayAsync(file) {
  if (!file || !replay.dirty) return;
  replay.dirty = false;
  try {
    const tmp = `${file}.tmp`;
    await fs.promises.writeFile(tmp, serializeReplay());
    await fs.promises.rename(tmp, file);
  } catch (error) {
    replay.dirty = true;
    console.warn(`[HEADROOM] replay store not saved: ${error.message}`);
  }
}

// Merges a saved store into memory. Expired or malformed entries are skipped,
// entries already in memory win. Returns the number of entries loaded.
export function loadHeadroomReplay(file) {
  if (!file) return 0;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn(`[HEADROOM] replay store not loaded: ${error.message}`);
    return 0;
  }
  if (data?.v !== HEADROOM_REPLAY_FILE_VERSION || !Array.isArray(data.entries)) return 0;
  const now = Date.now();
  let loaded = 0;
  for (const item of data.entries) {
    if (!Array.isArray(item)) continue;
    const [key, entry] = item;
    if (typeof key !== "string" || typeof entry?.text !== "string" || !Number.isFinite(entry?.at)) continue;
    if (now - entry.at > HEADROOM_REPLAY_TTL_MS || replay.map.has(key)) continue;
    replay.map.set(key, { text: entry.text, at: entry.at });
    replay.size += entry.text.length;
    loaded++;
  }
  trimReplay();
  return loaded;
}

function replayFile() {
  if (process.env.VITEST || !process.env.DATA_DIR) return null;
  return path.join(process.env.DATA_DIR, HEADROOM_REPLAY_FILE);
}

// Once per process (Next may load this module in several chunks).
function installReplayPersistence() {
  const file = replayFile();
  if (!file || globalThis.__headroomReplayPersistence) return;
  globalThis.__headroomReplayPersistence = true;
  const loaded = loadHeadroomReplay(file);
  if (loaded) console.log(`[HEADROOM] replay store loaded: ${loaded} entries, ${replay.size} chars`);
  // "exit" also fires for process.exit() inside the SIGTERM handlers.
  process.on("exit", () => {
    if (replay.map.size || replay.dirty) saveHeadroomReplay(file);
  });
  const timer = setInterval(() => { saveHeadroomReplayAsync(file); }, HEADROOM_REPLAY_SAVE_INTERVAL_MS);
  if (typeof timer.unref === "function") timer.unref();
}

installReplayPersistence();

export function headroomReplayStats() {
  return { entries: replay.map.size, chars: replay.size };
}

async function compressClaudeCacheSafe(body, projection, { url, model, timeoutMs, compressUserMessages, maxPayloadBytes, diagnostics }) {
  const { messages, targets } = projection;
  // Keyed by conversation and content, not position: shifted history
  // (compaction, cleared tool results) still replays. Scoped to the
  // conversation because Headroom may shape output by context (dedup against
  // sibling results, relevance to the current question).
  const conversation = conversationKeyFor(body);
  if (!conversation) {
    setDiagnostic(diagnostics, "no conversation key, compression would not be replayable");
    return null;
  }
  const keyFor = (rawText) => `${conversation}:${hashText(rawText)}`;

  let lastAssistant = -1;
  let leadingSystem = 0;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === ROLE.ASSISTANT) lastAssistant = i;
    if (i === leadingSystem && messages[i].role === ROLE.SYSTEM) leadingSystem++;
  }
  const frozenCount = Math.max(lastAssistant + 1, leadingSystem);

  const rawTexts = messages.map((m) => m.content);
  const replayed = new Set();
  for (let i = leadingSystem; i < messages.length; i++) {
    if (!targets[i] || typeof rawTexts[i] !== "string") continue;
    const text = replayGet(keyFor(rawTexts[i]));
    if (text === null) continue;
    targets[i].object[targets[i].key] = text;
    messages[i] = { ...messages[i], content: text };
    replayed.add(i);
  }
  if (diagnostics) {
    diagnostics.cacheSafe = true;
    diagnostics.replayed = replayed.size;
  }

  const fresh = [];
  for (let i = frozenCount; i < messages.length; i++) {
    if (!targets[i] || replayed.has(i)) continue;
    if (messages[i].role === ROLE.TOOL || (compressUserMessages && messages[i].role === ROLE.USER)) fresh.push(i);
  }
  if (!fresh.length) {
    setDiagnostic(diagnostics, SKIP_NO_FRESH_OUTPUT);
    if (diagnostics && replayed.size) diagnostics.after = captureSizeSnapshot(body);
    return null;
  }

  // Only the new turn goes to the proxy, led by the assistant turn that made
  // the tool calls (frozen, so tool names resolve). Older history would only
  // cost serialisation and proxy time: it may not change anyway.
  let sendFrom = leadingSystem;
  if (lastAssistant >= 0) {
    sendFrom = lastAssistant;
    while (sendFrom > 0 && messages[sendFrom - 1].role === ROLE.ASSISTANT) sendFrom--;
  }
  const tail = messages.slice(sendFrom);
  const frozenInTail = Math.max(0, frozenCount - sendFrom);

  const data = await callCompress(url, tail, model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes, frozenInTail);
  if (!data) {
    if (diagnostics && replayed.size) diagnostics.after = captureSizeSnapshot(body);
    return null;
  }
  const out = data.messages;
  if (out.length !== tail.length) {
    setDiagnostic(diagnostics, "proxy response did not match Claude message count");
    return null;
  }
  const updates = [];
  for (const i of fresh) {
    const actual = out[i - sendFrom];
    if (!actual || actual.role !== messages[i].role || actual.tool_call_id !== messages[i].tool_call_id) {
      setDiagnostic(diagnostics, "proxy response did not preserve Claude message order");
      return null;
    }
    const text = textFromHeadroomMessage(actual);
    if (text === null) {
      setDiagnostic(diagnostics, "proxy response missing Claude text content");
      return null;
    }
    if (text.length < rawTexts[i].length) updates.push({ i, text });
  }
  let charsSaved = 0;
  for (const { i, text } of updates) {
    targets[i].object[targets[i].key] = text;
    charsSaved += rawTexts[i].length - text.length;
    replaySet(keyFor(rawTexts[i]), text);
  }
  if (diagnostics) {
    diagnostics.cacheSafe = true;
    diagnostics.charsSaved = charsSaved;
    diagnostics.after = captureSizeSnapshot(body);
  }
  return data;
}

// POST messages to Headroom /v1/compress; returns compressed messages + stats or null.
// With a frozen prefix only the messages after it cost Headroom real work, so
// the size limit applies to those; without one it applies to the whole payload.
async function callCompress(url, messages, model, timeoutMs, compressUserMessages, diagnostics, maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES, frozenCount = 0) {
  const endpoint = buildCompressEndpoint(url);
  diagnostics.endpoint = maskEndpoint(endpoint);
  const payload = { messages, model };
  const config = {};
  if (compressUserMessages) config.compress_user_messages = true;
  const frozen = Number.isInteger(frozenCount) && frozenCount > 0 ? frozenCount : 0;
  if (frozen) config.frozen_message_count = frozen;
  if (Object.keys(config).length) payload.config = config;
  const serialized = JSON.stringify(payload);
  const payloadBytes = new TextEncoder().encode(serialized).length;
  diagnostics.payloadBytes = payloadBytes;
  const workBytes = frozen ? jsonBytes(messages.slice(frozen)) : payloadBytes;
  if (workBytes > maxPayloadBytes) {
    setDiagnostic(diagnostics, `${SKIP_PAYLOAD_TOO_LARGE} (${workBytes}B > ${maxPayloadBytes}B)`);
    return null;
  }
  // Headroom accepts a shared token (HEADROOM_PROXY_TOKEN on both sides) and
  // then rejects every non-loopback caller without it. The token never leaves
  // the server: it is read from the environment, not from settings.
  const headers = { "Content-Type": "application/json" };
  const proxyToken = process.env.HEADROOM_PROXY_TOKEN;
  if (proxyToken) headers["x-headroom-proxy-token"] = proxyToken;
  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: serialized,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    setDiagnostic(diagnostics, `request failed: ${describeFetchError(error)}`);
    return null;
  }
  if (!res.ok) {
    setDiagnostic(diagnostics, `proxy returned HTTP ${res.status}`);
    return null;
  }
  const data = await res.json();
  if (!Array.isArray(data?.messages)) {
    setDiagnostic(diagnostics, "proxy response missing messages[]");
    return null;
  }
  return data;
}

// Compress request body via Headroom proxy. Fail-open: returns null on any error.
// /v1/compress only understands OpenAI shape, so Claude bodies are translated
// to OpenAI, compressed, then translated back using 9Router's own translators.
export async function compressWithHeadroom(body, { enabled, url, model, format, compressUserMessages, timeoutMs = DEFAULT_TIMEOUT_MS, maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES, cacheSafe = false, diagnostics = null } = {}) {
  timeoutMs = normalizeTimeout(timeoutMs);
  maxPayloadBytes = normalizeMaxPayload(maxPayloadBytes);
  if (!enabled) {
    setDiagnostic(diagnostics, "disabled");
    return null;
  }
  if (!url) {
    setDiagnostic(diagnostics, "missing proxy URL");
    return null;
  }
  if (!body) {
    setDiagnostic(diagnostics, "missing request body");
    return null;
  }

  try {
    if (diagnostics) diagnostics.before = captureSizeSnapshot(body);

    const toolOutputs = collectToolOutputText(body, format);
    if (toolOutputs) {
      if (!toolOutputs.messages.length) {
        setDiagnostic(diagnostics, "no eligible plain-text tool output");
        return null;
      }
      const data = await callCompress(url, toolOutputs.messages, model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes);
      if (!data || !applyToolOutputText(toolOutputs, data.messages, diagnostics)) return null;
      if (diagnostics) diagnostics.after = captureSizeSnapshot(body);
      return data;
    }

    // Keep Claude's documents, tool blocks and signatures in their native form.
    // Only validated text leaves are copied back after compression.
    if (format === FORMATS.CLAUDE) {
      const projection = collectClaudeHeadroomMessages(body);
      if (!projection) {
        setDiagnostic(diagnostics, "Claude request has no eligible text content");
        return null;
      }
      if (cacheSafe) {
        return await compressClaudeCacheSafe(body, projection, { url, model, timeoutMs, compressUserMessages, maxPayloadBytes, diagnostics });
      }
      const data = await callCompress(url, projection.messages, model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes);
      if (!data) return null;
      if (!applyProjectedHeadroomMessages(projection, data.messages, diagnostics, "Claude")) return null;
      if (diagnostics) diagnostics.after = captureSizeSnapshot(body);
      return data;
    }

    // OpenAI Responses shape (Codex): body.input holds Responses items, NOT OpenAI
    // messages. Translate input -> OpenAI -> compress -> translate back to input so
    // body.input keeps the Responses contract (the proxy only understands OpenAI). (#1998)
    if (format === "openai-responses") {
      if (hasUnsafeResponsesInputForCompression(body)) {
        setDiagnostic(diagnostics, "skipped: openai-responses tool/reasoning input is not safe to compress");
        return null;
      }
      const oai = openaiResponsesToOpenAIRequest(model, body, false);
      if (!Array.isArray(oai?.messages)) {
        setDiagnostic(diagnostics, "openai-responses request did not translate to messages[]");
        return null;
      }
      const data = await callCompress(url, oai.messages, model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes);
      if (!data) return null;
      // input: undefined so the translator rebuilds input from the compressed
      // messages instead of returning the original input unchanged.
      const responsesBody = openaiToOpenAIResponsesRequest(
        model,
        { ...oai, input: undefined, messages: data.messages },
        false
      );
      if (Array.isArray(responsesBody?.input)) body.input = responsesBody.input;
      if (diagnostics) diagnostics.after = captureSizeSnapshot(body);
      return data;
    }

    // Kiro shape: conversationState.history/currentMessage are projected to
    // OpenAI messages for the proxy, then copied back into the original Kiro
    // fields. Keep the provider payload shape intact for Kiro's executor.
    if (format === "kiro") {
      const projection = collectKiroHeadroomMessages(body);
      if (!projection) {
        setDiagnostic(diagnostics, "Kiro request did not project to messages[]");
        return null;
      }
      const data = await callCompress(url, projection.messages, model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes);
      if (!data) return null;
      if (!applyProjectedHeadroomMessages(projection, data.messages, diagnostics, "Kiro")) return null;
      if (diagnostics) diagnostics.after = captureSizeSnapshot(body);
      return data;
    }

    // CommandCode keeps native blocks under params. Project text for Headroom,
    // then update only those fields so tool calls, reasoning and images survive.
    if (format === FORMATS.COMMANDCODE) {
      const projection = collectCommandCodeHeadroomMessages(body);
      if (!projection) {
        setDiagnostic(diagnostics, "CommandCode request did not project to messages[]");
        return null;
      }
      const data = await callCompress(url, projection.messages, model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes);
      if (!data) return null;
      if (!applyProjectedHeadroomMessages(projection, data.messages, diagnostics, "CommandCode")) return null;
      if (diagnostics) diagnostics.after = captureSizeSnapshot(body);
      return data;
    }

    // Codex / Responses `input` is not Chat Completions `messages`. Writing
    // Headroom's messages[] back onto input drops the user prompt.
    if (format === "openai-responses" || format === "openai-response" || format === "codex") {
      return null;
    }

    // OpenAI shape: messages/input go straight to the proxy.
    const key = Array.isArray(body.messages) ? "messages"
      : Array.isArray(body.input) ? "input"
      : null;
    if (!key) {
      setDiagnostic(diagnostics, `unsupported ${format || "unknown"} request shape`);
      return null;
    }
    const data = await callCompress(url, body[key], model, timeoutMs, compressUserMessages, diagnostics || {}, maxPayloadBytes);
    if (!data) return null;
    body[key] = data.messages;
    if (diagnostics) diagnostics.after = captureSizeSnapshot(body);
    return data;
  } catch (error) {
    setDiagnostic(diagnostics, `unexpected error: ${error?.message || String(error)}`);
    return null;
  }
}

export function formatHeadroomLog(stats) {
  if (!stats) return null;
  const before = stats.tokens_before || 0;
  const after = stats.tokens_after || 0;
  const delta = stats.tokens_saved || 0;
  const pct = before > 0 ? ((delta / before) * 100).toFixed(1) : "0";
  return `reported token delta=${delta} before=${before}${after ? ` after=${after}` : ""} (${pct}%)`.trim();
}

export function formatHeadroomSizeLog(diagnostics) {
  const before = diagnostics?.before;
  const after = diagnostics?.after;
  if (!before || !after) return "";
  const effective = before.bodyBytes > 0
    ? (((before.bodyBytes - after.bodyBytes) / before.bodyBytes) * 100).toFixed(1)
    : "0.0";
  return `body=${before.bodyBytes}B→${after.bodyBytes}B messages=${before.messageBytes}B→${after.messageBytes}B tools=${before.toolSchemaBytes || 0}B→${after.toolSchemaBytes || 0}B toolHistory=${before.toolHistoryBytes || 0}B→${after.toolHistoryBytes || 0}B effective=${effective}%`;
}

export function isHeadroomPhantomSavings(stats, diagnostics, minShrinkRatio = 0.05) {
  if (!stats?.tokens_saved || stats.tokens_saved <= 0) return false;
  // Cache-safe mode only touches the newest turn, so the whole body shrinks by
  // a few percent at most. What counts there is whether the leaves shrank.
  if (diagnostics?.cacheSafe) return !(diagnostics.charsSaved > 0);
  // Keep the body check for savings in Claude's top-level system prompt.
  return ["bodyBytes", "messageBytes"].every((key) => {
    const before = diagnostics?.before?.[key] || 0;
    const after = diagnostics?.after?.[key] || 0;
    return before > 0 && after > 0 && after >= before * (1 - minShrinkRatio);
  });
}
