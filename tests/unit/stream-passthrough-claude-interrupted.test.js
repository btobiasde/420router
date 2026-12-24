// A Claude-format passthrough stream cut off by the client still has to book the
// output it already delivered. Anthropic content_block_delta events carry the
// text; without counting them the interrupted estimate stayed at message_start.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/usageDb.js", () => ({
  appendRequestLog: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  trackPendingRequest: vi.fn(),
}));

const { createPassthroughStreamWithLogger } = await import("../../open-sse/utils/stream.js");
const { addBufferToUsage } = await import("../../open-sse/utils/usageTracking.js");

const enc = new TextEncoder();
const dec = new TextDecoder();

const sse = (o) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
const START = sse({
  type: "message_start",
  message: {
    id: "m1",
    model: "claude-opus-5-6",
    usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0, output_tokens: 1 },
  },
});
const DELTA = sse({
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: "x".repeat(4000) },
});

describe("Claude passthrough stream interrupted by the client", () => {
  it("estimates the output tokens from the content_block_delta text", async () => {
    const onStreamComplete = vi.fn();
    const stream = createPassthroughStreamWithLogger("claude", null, "claude-opus-5-6", "c1", null, onStreamComplete, null, null, "claude");
    const writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    const reading = (async () => {
      let out = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out += dec.decode(value, { stream: true });
      }
      return out;
    })();

    await writer.write(enc.encode(START + DELTA));
    stream.finalizeInterrupted();
    await writer.close();
    const out = await reading;

    expect(out).toContain("content_block_delta");
    expect(onStreamComplete).toHaveBeenCalledTimes(1);
    const [, usage, , meta] = onStreamComplete.mock.calls[0];
    const output = usage.output_tokens ?? usage.completion_tokens;
    expect(output).toBeGreaterThan(500);
    expect(meta).toEqual({ interrupted: true });
  });

  it("adds the 2000-token buffer only to estimated usage", () => {
    const real = addBufferToUsage({ prompt_tokens: 37, completion_tokens: 5 });
    expect(real.prompt_tokens).toBe(37);
    expect(real.total_tokens).toBe(42);

    const estimated = addBufferToUsage({ prompt_tokens: 37, completion_tokens: 5, total_tokens: 42, estimated: true });
    expect(estimated.prompt_tokens).toBe(2037);
    expect(estimated.total_tokens).toBe(2042);
  });
});
