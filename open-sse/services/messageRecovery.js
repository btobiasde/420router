import { HTTP_STATUS, MESSAGE_RECOVERY } from "../config/runtimeConfig.js";
import { FORMATS } from "../translator/formats.js";
import { CLAUDE_BLOCK, CLAUDE_DELTA, CLAUDE_EVENT, CLAUDE_STOP } from "../translator/schema/index.js";
import { buildStreamErrorBytes } from "../utils/streamHelpers.js";
import { CLAUDE_PING_PAYLOAD, getCodeBuddySSEHeaders } from "../handlers/chatCore/codebuddyHeartbeat.js";
import { waitOrAbort } from "./rateLimitWait.js";

const encoder = new TextEncoder();
const ping = encoder.encode(CLAUDE_PING_PAYLOAD);
const transient = new Set(["gateway_timeout", "bad_gateway", "service_unavailable", "overloaded_error", "api_error", "server_error", "stream_disconnected", "internal_server_error"]);

export function transientStreamError(error) {
  return transient.has(error?.code || error?.type);
}
const retryStatus = new Set([HTTP_STATUS.BAD_GATEWAY, HTTP_STATUS.SERVICE_UNAVAILABLE, HTTP_STATUS.GATEWAY_TIMEOUT]);
let retainedBytes = 0;

// Only client tools can be replayed safely: a hosted tool may already have
// changed external state by the time its first event reaches the router.
export function canRecoverMessages(path, body, client) {
  if (!MESSAGE_RECOVERY.enabled || !path.endsWith("/v1/messages") || body?.stream !== true) return false;
  if (body.mcp_servers?.length || body.container) return false;
  const tools = body.tools ?? [];
  return Array.isArray(tools) && (client === "claude" || tools.length > 0)
    && tools.every(tool => tool?.name && (!tool.type || tool.type === "custom"));
}

function isStream(response) {
  return response?.ok && response.body && response.headers.get("content-type")?.toLowerCase().includes("text/event-stream");
}

// The translator emits one data line per event. Parse complete lines only:
// passthrough can split event/data, UTF-8 characters and CRLF across reads.
function messageState() {
  let pending = "";
  let result = null;
  let started = false;
  let reason = null;
  let usable = false;
  let malformed = false;
  let toolCount = 0;
  const open = new Map();
  const ids = new Set();
  const decoder = new TextDecoder();

  function inspect(event) {
    const { type, index, delta, content_block: block } = event;
    switch (type) {
      case CLAUDE_EVENT.PING: break;
      case CLAUDE_EVENT.ERROR:
        return transientStreamError(event.error) ? "interrupted" : "error";
      case CLAUDE_EVENT.MESSAGE_START:
        if (started || !event.message) malformed = true;
        started = true;
        break;
      case CLAUDE_EVENT.CONTENT_BLOCK_START:
        if (!started || !block || open.has(index)) return "malformed";
        if (block.type === CLAUDE_BLOCK.SERVER_TOOL_USE || block.type === "mcp_tool_use") return "passthrough";
        if (block.type === CLAUDE_BLOCK.TOOL_USE) {
          if (!block.id || !block.name || ids.has(block.id)) malformed = true;
          ids.add(block.id);
          toolCount++;
        }
        if (block.type === CLAUDE_BLOCK.TEXT && block.text?.trim()) usable = true;
        open.set(index, { type: block.type, json: "" });
        break;
      case CLAUDE_EVENT.CONTENT_BLOCK_DELTA: {
        const entry = open.get(index);
        if (!entry) return "malformed";
        if (delta?.type === CLAUDE_DELTA.TEXT && delta.text?.trim()) usable = true;
        if (delta?.type === CLAUDE_DELTA.INPUT_JSON) entry.json += delta.partial_json || "";
        break;
      }
      case CLAUDE_EVENT.CONTENT_BLOCK_STOP: {
        const entry = open.get(index);
        if (!entry) return "malformed";
        if (entry.type === CLAUDE_BLOCK.TOOL_USE && entry.json) {
          try {
            const args = JSON.parse(entry.json);
            if (!args || typeof args !== "object" || Array.isArray(args)) malformed = true;
          } catch { malformed = true; }
        }
        open.delete(index);
        break;
      }
      case CLAUDE_EVENT.MESSAGE_DELTA:
        reason = delta?.stop_reason ?? reason;
        break;
      case CLAUDE_EVENT.MESSAGE_STOP:
        if (reason === CLAUDE_STOP.REFUSAL || reason === CLAUDE_STOP.MAX_TOKENS || reason === CLAUDE_STOP.STOP_SEQUENCE) {
          return started && !malformed && !open.size && !toolCount ? "complete" : "error";
        }
        if (!started || !reason || malformed || open.size || (reason === CLAUDE_STOP.TOOL_USE && !toolCount)) return "malformed";
        if (reason === CLAUDE_STOP.END_TURN && !usable && !toolCount) return "empty";
        return "complete";
    }
    return null;
  }

  return (chunk) => {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      // Passthrough emits the final blank line in its own chunk. Releasing at
      // the data line would leave Claude Code waiting for the end of the event.
      if (result && (line === "" || line === "\r")) return result;
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let event;
      try { event = JSON.parse(data); } catch { malformed = true; continue; }
      if (!event?.type) { malformed = true; continue; }
      result ??= inspect(event);
    }
    return null;
  };
}

// Keep one complete turn private, not just its first tool. Some clients start
// executing a tool at content_block_stop, before message_stop or the next tool.
// Once any non-ping bytes are released we never issue another request.
export async function recoverMessages({ dispatch, signal, log, config = MESSAGE_RECOVERY }) {
  const stop = new AbortController();
  const client = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const route = { previous: new Map(), current: new Map() };
  let response = await dispatch(route, client);
  if (!isStream(response)) return response;

  let reader = response.body.getReader();
  let timer;
  let finished = false;
  let committed = false;
  let bytes = 0;
  let parts = [];
  let retry = 0;
  let wasEmpty = false;
  const reset = () => {
    retainedBytes -= bytes;
    bytes = 0;
    parts = [];
  };
  const cancelReader = () => {
    const active = reader;
    reader = null;
    active?.cancel().catch(() => {});
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    clearInterval(timer);
    client.removeEventListener("abort", abort);
    cancelReader();
    reset();
  };
  function abort() {
    finish();
  }
  const release = (controller) => {
    committed = true;
    clearInterval(timer);
    const output = new Uint8Array(bytes);
    let offset = 0;
    for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
    reset();
    if (output.length) controller.enqueue(output);
  };
  const readAttempt = async () => {
    const inspect = messageState();
    reader ??= response.body.getReader();
    while (!client.aborted) {
      const { done, value } = await reader.read();
      if (client.aborted) return "cancelled";
      if (done) return "truncated";
      parts.push(value);
      bytes += value.byteLength;
      retainedBytes += value.byteLength;
      if (bytes >= config.maxBytes || retainedBytes >= config.maxTotalBytes) return "passthrough";
      const result = inspect(value);
      if (result) return result;
    }
    return "cancelled";
  };

  const body = new ReadableStream({
    start(controller) {
      if (client.aborted) { finish(); controller.close(); return; }
      client.addEventListener("abort", abort, { once: true });
      controller.enqueue(ping);
      timer = setInterval(() => {
        if (!finished && !committed && controller.desiredSize > 0) controller.enqueue(ping);
      }, config.heartbeatMs);
      timer.unref?.();
    },
    async pull(controller) {
      try {
        if (committed) {
          const { done, value } = await reader.read();
          if (!done && !client.aborted) { controller.enqueue(value); return; }
        } else {
          while (!client.aborted) {
            let outcome;
            if (isStream(response)) {
              try { outcome = await readAttempt(); } catch { outcome = "interrupted"; }
              if (client.aborted) break;
              if (outcome === "passthrough") {
                log?.warn?.("RECOVERY", "Releasing stream without further retries");
                release(controller);
                return;
              }
              if (outcome === "error") {
                // A definitive rejection must not release a partial client tool.
                controller.enqueue(buildStreamErrorBytes(HTTP_STATUS.BAD_REQUEST, "Upstream rejected the request", FORMATS.CLAUDE));
                committed = true;
                break;
              }
              // Models end a turn without text when there is nothing to answer. The second
              // empty answer in a row is meant that way, not a fault to retry or report.
              if (outcome === "complete" || (outcome === "empty" && wasEmpty)) {
                if (retry) log?.info?.("RECOVERY", outcome === "empty" ? "Empty again, passing the answer on" : `Recovered after ${retry} retries`);
                release(controller);
                break;
              }
              wasEmpty = outcome === "empty";
              cancelReader();
              reset();
            } else {
              wasEmpty = false;
              response?.body?.cancel().catch(() => {});
              if (!retryStatus.has(response?.status) || response.headers.has("retry-after") || response.headers.get("x-should-retry") === "false") break;
              outcome = `HTTP ${response.status}`;
            }
            if (retry >= config.backoffMs.length) break;
            const delay = config.backoffMs[retry++];
            log?.warn?.("RECOVERY", `${outcome}, retry ${retry}/${config.backoffMs.length} in ${delay}ms`);
            if (!await waitOrAbort(delay, client) || client.aborted) break;
            route.previous = route.current;
            route.previousConnection = route.connection;
            route.current = new Map();
            route.connection = null;
            response = await dispatch(route, client);
            if (client.aborted) response?.body?.cancel().catch(() => {});
          }
        }
      } catch {
        log?.warn?.("RECOVERY", "Failed to resume Messages stream");
      }
      if (!client.aborted && !committed) {
        log?.warn?.("RECOVERY", `No complete response after ${retry} retries`);
        controller.enqueue(buildStreamErrorBytes(HTTP_STATUS.BAD_GATEWAY, "Upstream stream interrupted", FORMATS.CLAUDE));
      }
      finish();
      if (!stop.signal.aborted) controller.close();
    },
    cancel() {
      stop.abort();
      finish();
    },
  });
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(getCodeBuddySSEHeaders())) headers.set(name, value);
  headers.delete("content-length");
  return new Response(body, { headers });
}
