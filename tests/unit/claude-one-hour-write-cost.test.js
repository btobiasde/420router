// Anthropic bills a 1h cache write at 2x input, a 5m write at 1.25x. The split comes
// nested in message_start only and has to survive until the cost is calculated.
import { describe, it, expect } from "vitest";
import "../translator/registerAll.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSETransformStreamWithLogger, createPassthroughStreamWithLogger } from "../../open-sse/utils/stream.js";
import { canonicalizeUsage } from "../../open-sse/utils/usageTracking.js";
import { extractUsageFromResponse } from "../../open-sse/handlers/chatCore/requestDetail.js";
import { assumedOneHourWrites, calculateCostFromTokens, getPricingForModel } from "../../open-sse/providers/pricing.js";

const START = { input_tokens: 10, cache_creation_input_tokens: 5000, cache_read_input_tokens: 90000, cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 4000 }, output_tokens: 1 };
const sse = (o) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
const STREAM = [
  sse({ type: "message_start", message: { id: "msg_1", model: "claude-opus-5-6", usage: START } }),
  sse({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
  sse({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } }),
  sse({ type: "content_block_stop", index: 0 }),
  sse({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { input_tokens: 10, cache_creation_input_tokens: 5000, cache_read_input_tokens: 90000, output_tokens: 20 } }),
  sse({ type: "message_stop" }),
].join("");

async function stored(make) {
  let usage = null;
  const input = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(STREAM)); c.close(); } });
  await new Response(input.pipeThrough(make((_c, u) => { usage = u; }))).text();
  return canonicalizeUsage(usage);
}
const EXPECTED = { prompt_tokens: 95010, cached_tokens: 90000, cache_creation_input_tokens: 5000, cache_creation_1h_input_tokens: 4000, completion_tokens: 20 };

describe("1h cache writes", () => {
  it("reach storage from every path", async () => {
    expect(await stored((done) => createPassthroughStreamWithLogger("claude", null, "claude-opus-5-6", null, {}, done, null, null, FORMATS.CLAUDE))).toMatchObject(EXPECTED);
    expect(await stored((done) => createSSETransformStreamWithLogger(FORMATS.CLAUDE, FORMATS.OPENAI, "claude", null, null, "claude-opus-5-6", null, {}, done))).toMatchObject(EXPECTED);
    expect(canonicalizeUsage(extractUsageFromResponse({ usage: { ...START, output_tokens: 20 } }))).toMatchObject(EXPECTED);
  });

  it("cost twice the input price", () => {
    const pricing = getPricingForModel("claude", "claude-opus-5-6");
    const cost = calculateCostFromTokens(EXPECTED, pricing);
    expect(cost).toBeCloseTo((10 * 4 + 90000 * 0.2 + 1000 * 5 + 4000 * 8 + 20 * 20) / 1e6, 10);
  });

  it("are assumed for totals without a split on Anthropic only", () => {
    expect(assumedOneHourWrites("claude", 500)).toBe(500);
    expect(assumedOneHourWrites("opencode-go", 500)).toBe(0);
  });

  it("add no field when there are none", () => {
    expect(canonicalizeUsage({ prompt_tokens: 5, completion_tokens: 1 })).not.toHaveProperty("cache_creation_1h_input_tokens");
  });
});
