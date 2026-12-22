// One measurement for both probe paths: an OpenAI-format SSE stream in, first
// token, last token, output tokens and tok/s out.

const PROBE_MIN_GEN_MS = 250;
const PROBE_MIN_OUTPUT_TOKENS = 50;

export function isBusyBody(status, text) {
  return status === 429 && String(text || "").includes("plan_slots_busy");
}

export function markBusy(row, message = "All agent slots busy") {
  row.status = "busy";
  row.error = message;
  return row;
}

export function markError(row, message) {
  row.status = "error";
  row.error = String(message || "Probe failed").slice(0, 500);
  return row;
}

function outputText(chunk) {
  let out = "";
  for (const choice of chunk?.choices || []) {
    const d = choice?.delta || {};
    const text = d.content ?? choice?.text ?? "";
    const reasoning = d.reasoning_content ?? d.reasoning ?? "";
    if (text) out += text;
    if (reasoning) out += reasoning;
  }
  return out;
}

function usageOf(chunk) {
  const u = chunk?.usage;
  if (!u || typeof u !== "object") return null;
  return {
    outputTokens: Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0,
    reasoningTokens: Number(u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens ?? 0) || 0,
  };
}

// Consume an SSE body. Generation ends at the last content/reasoning chunk,
// not at [DONE] or stream end: the server may keep the stream open long after
// the last token. A final line without a trailing newline is parsed too.
async function readStream(reader) {
  const decoder = new TextDecoder();
  const state = { firstTokenAt: null, lastTokenAt: null, outputTokens: 0, reasoningTokens: 0, hasUsage: false, streamError: null };
  let buf = "";

  function handleLine(trimmed) {
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let chunk;
    try { chunk = JSON.parse(payload); } catch { return; }
    if (chunk?.error && !Array.isArray(chunk.choices)) {
      const err = chunk.error;
      state.streamError = typeof err === "string" ? err : (err.message || JSON.stringify(err));
      return;
    }
    const usage = usageOf(chunk);
    if (usage) {
      state.outputTokens = usage.outputTokens;
      state.reasoningTokens = usage.reasoningTokens;
      state.hasUsage = true;
    }
    if (outputText(chunk)) {
      const now = Date.now();
      if (state.firstTokenAt == null) state.firstTokenAt = now;
      state.lastTokenAt = now;
    }
  }

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      handleLine(buf.slice(0, nl).trim());
      buf = buf.slice(nl + 1);
    }
  }
  buf += decoder.decode();
  if (buf.trim()) handleLine(buf.trim());
  return state;
}

export async function measureStream(row, reader, startedAt) {
  const state = await readStream(reader);
  if (state.streamError) {
    row.totalMs = Date.now() - startedAt;
    return markError(row, state.streamError);
  }
  if (state.firstTokenAt == null) {
    row.status = "empty";
    row.error = state.hasUsage && state.outputTokens === 0 ? "No output tokens" : "No output received";
    row.totalMs = Date.now() - startedAt;
    if (state.hasUsage) { row.outputTokens = state.outputTokens; row.reasoningTokens = state.reasoningTokens; }
    return row;
  }
  const genMs = Math.max(0, state.lastTokenAt - state.firstTokenAt);
  const outputTokens = state.hasUsage ? state.outputTokens : null;
  row.ok = true;
  row.status = "ok";
  row.ttftMs = Math.round(state.firstTokenAt - startedAt);
  row.genMs = Math.round(genMs);
  row.totalMs = Math.round(state.lastTokenAt - startedAt);
  row.outputTokens = outputTokens;
  row.reasoningTokens = state.reasoningTokens;
  // Same rule as the live sessions: tok/s over generation, only when the
  // generation phase and the output are long enough to mean something.
  row.tps = outputTokens != null && genMs > PROBE_MIN_GEN_MS && outputTokens >= PROBE_MIN_OUTPUT_TOKENS
    ? Math.round((outputTokens / (genMs / 1000)) * 10) / 10
    : null;
  return row;
}
