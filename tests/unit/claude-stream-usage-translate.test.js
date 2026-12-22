import { describe, expect, it } from "vitest";
import "../translator/registerAll.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSETransformStreamWithLogger } from "../../open-sse/utils/stream.js";
import { canonicalizeUsage } from "../../open-sse/utils/usageTracking.js";

// Cursor talks OpenAI to the router, the router talks Claude upstream, so the
// Claude stream is translated to OpenAI. Anthropic reports input_tokens WITHOUT
// the cached part; the stored usage must still add up to the real prompt size.

function sse(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

const STREAM = [
  sse("message_start", { type: "message_start", message: { id: "msg_1", model: "claude-opus-5-5", usage: { input_tokens: 4, cache_read_input_tokens: 180000, cache_creation_input_tokens: 2000, output_tokens: 1 } } }),
  sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
  sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } }),
  sse("content_block_stop", { type: "content_block_stop", index: 0 }),
  sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 42 } }),
  sse("message_stop", { type: "message_stop" }),
].join("");

async function run(targetFormat, sourceFormat) {
  let stored = null;
  const encoder = new TextEncoder();
  const input = new ReadableStream({ start(c) { c.enqueue(encoder.encode(STREAM)); c.close(); } });
  const out = input.pipeThrough(createSSETransformStreamWithLogger(
    targetFormat, sourceFormat, "claude", null, null, "claude-opus-5-5", null, { messages: [] },
    (_content, usage) => { stored = usage; },
  ));
  const reader = out.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return { text, stored };
}

describe("Claude upstream usage reaching storage", () => {
  it("claude -> openai (Cursor): stored prompt equals uncached + read + write", async () => {
    const { stored } = await run(FORMATS.CLAUDE, FORMATS.OPENAI);
    const canonical = canonicalizeUsage(stored);
    expect(canonical.prompt_tokens).toBe(4 + 180000 + 2000);
    expect(canonical.cached_tokens).toBe(180000);
    expect(canonical.cache_creation_input_tokens).toBe(2000);
    expect(canonical.completion_tokens).toBe(42);
  });

  it("claude passthrough (Claude Code): same numbers", async () => {
    const { stored } = await run(FORMATS.CLAUDE, FORMATS.CLAUDE);
    const canonical = canonicalizeUsage(stored);
    expect(canonical.prompt_tokens).toBe(4 + 180000 + 2000);
    expect(canonical.cached_tokens).toBe(180000);
  });

  it("client sees an OpenAI usage whose prompt includes the cache", async () => {
    const { text } = await run(FORMATS.CLAUDE, FORMATS.OPENAI);
    const chunks = text.split("\n").filter((l) => l.startsWith("data: ") && l !== "data: [DONE]").map((l) => JSON.parse(l.slice(6)));
    const usage = chunks.map((c) => c.usage).filter(Boolean).at(-1);
    expect(usage.prompt_tokens).toBeGreaterThanOrEqual(4 + 180000 + 2000);
    expect(usage.prompt_tokens_details.cached_tokens).toBe(180000);
  });
});
