// Rebuilds an Anthropic Messages response from its SSE stream.
//
// Non-streaming Claude requests are sent upstream as streams: without
// streaming Anthropic returns no headers until the whole answer is done, and a
// long Fable/xhigh turn outlasts any header timeout (seen as "502 fetch
// connect timeout", retried every 3 min forever). The client still gets the
// exact JSON a non-streaming call returns: every content block in order, with
// thinking signatures, redacted thinking, tool inputs and the final usage.

function parseEvents(rawSse) {
  const events = [];
  for (const line of String(rawSse || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      events.push(JSON.parse(payload));
    } catch {
      // a malformed line does not invalidate the rest of the stream
    }
  }
  return events;
}

function applyDelta(block, delta) {
  if (!block || !delta) return;
  switch (delta.type) {
    case "text_delta":
      block.text = (block.text || "") + (delta.text || "");
      break;
    case "thinking_delta":
      block.thinking = (block.thinking || "") + (delta.thinking || "");
      break;
    case "signature_delta":
      block.signature = (block.signature || "") + (delta.signature || "");
      break;
    case "input_json_delta":
      block._partialJson = (block._partialJson || "") + (delta.partial_json || "");
      break;
    case "citations_delta":
      if (delta.citation) (block.citations ||= []).push(delta.citation);
      break;
    default:
      break;
  }
}

function finishBlock(block) {
  if (!block || typeof block !== "object") return block;
  if ("_partialJson" in block) {
    const raw = block._partialJson;
    delete block._partialJson;
    if (raw) {
      try {
        block.input = JSON.parse(raw);
      } catch {
        block.input = block.input && Object.keys(block.input).length ? block.input : {};
      }
    }
  }
  return block;
}

/**
 * @returns {null | { error: object } | object}  Anthropic message, an error, or null when not a Claude stream
 */
export function claudeSseToMessage(rawSse) {
  const events = parseEvents(rawSse);
  let message = null;
  const blocks = [];

  for (const ev of events) {
    switch (ev?.type) {
      case "error":
        return { error: ev.error || { type: "api_error", message: "Upstream stream error" } };
      case "message_start":
        message = { ...(ev.message || {}), content: [] };
        break;
      case "content_block_start":
        blocks[ev.index] = { ...(ev.content_block || {}) };
        break;
      case "content_block_delta":
        applyDelta(blocks[ev.index], ev.delta);
        break;
      case "content_block_stop":
        finishBlock(blocks[ev.index]);
        break;
      case "message_delta":
        if (!message) break;
        if (ev.delta) {
          if ("stop_reason" in ev.delta) message.stop_reason = ev.delta.stop_reason;
          if ("stop_sequence" in ev.delta) message.stop_sequence = ev.delta.stop_sequence;
          if (ev.delta.stop_details !== undefined) message.stop_details = ev.delta.stop_details;
        }
        if (ev.usage) message.usage = { ...(message.usage || {}), ...ev.usage };
        break;
      default:
        break;
    }
  }

  if (!message) return null;
  message.content = blocks.filter(Boolean).map(finishBlock);
  return message;
}
