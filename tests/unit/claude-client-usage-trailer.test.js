import { describe, it, expect, vi } from "vitest";
import "../translator/registerAll.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSETransformStreamWithLogger } from "../../open-sse/utils/stream.js";

const line = (o) => `data: ${JSON.stringify({ id: "chatcmpl-12345678", object: "chat.completion.chunk", created: 1, model: "m", ...o })}\n\n`;
const TEXT = line({ choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] });
const finish = (usage) => line({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], ...(usage ? { usage } : {}) });
const REAL = { prompt_tokens: 60000, completion_tokens: 12, total_tokens: 60012, prompt_tokens_details: { cached_tokens: 58000 } };
const DONE = "data: [DONE]\n\n";
const events = (text) => text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
const translator = () => createSSETransformStreamWithLogger(FORMATS.OPENAI, FORMATS.CLAUDE, "openai-compatible-chat-x", null, null, "m", null, { messages: [{ role: "user", content: "hi" }] });

async function run(...parts) {
  const input = new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } });
  return events(await new Response(input.pipeThrough(translator())).text());
}
const ends = (list) => list.filter((e) => e.type === "message_delta" || e.type === "message_stop").map((e) => e.type);
const usageOf = (list) => list.find((e) => e.type === "message_delta").usage;

describe("token counts for Claude clients on chat upstreams", () => {
  it.each([["no usage", null], ["an estimate", { prompt_tokens: 90000, completion_tokens: 0, estimated: true }]])("come from the trailer when the finish chunk has %s", async (_name, usage) => {
    const list = await run(TEXT, finish(usage), line({ choices: [], usage: REAL }), DONE);
    expect(ends(list)).toEqual(["message_delta", "message_stop"]);
    expect(usageOf(list)).toMatchObject({ cache_read_input_tokens: 58000, output_tokens: 12 });
    expect(usageOf(list).input_tokens).toBeLessThan(60000 - 58000 + 5000);
  });

  it("still ends the message when no trailer comes", async () => {
    for (const parts of [[TEXT, finish(), DONE], [TEXT, finish()]]) {
      const list = await run(...parts);
      expect(ends(list)).toEqual(["message_delta", "message_stop"]);
      expect(usageOf(list).input_tokens).toBeGreaterThan(0);
    }
  });

  it("does not wait when the finish chunk has the real counts", async () => {
    const list = await run(TEXT, finish(REAL), DONE);
    expect(ends(list)).toEqual(["message_delta", "message_stop"]);
    expect(usageOf(list).cache_read_input_tokens).toBe(58000);
  });

  it("ends the message after a short wait when the upstream stalls", async () => {
    vi.useFakeTimers();
    try {
      const t = translator(); const writer = t.writable.getWriter(); const reader = t.readable.getReader(); let text = "";
      const pump = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; text += new TextDecoder().decode(value); } })();
      await writer.write(new TextEncoder().encode(TEXT + finish()));
      await vi.advanceTimersByTimeAsync(10);
      expect(text).not.toContain("message_stop");
      await vi.advanceTimersByTimeAsync(3000);
      expect(ends(events(text))).toEqual(["message_delta", "message_stop"]);
      await writer.close(); await pump;
      expect(ends(events(text))).toEqual(["message_delta", "message_stop"]);
    } finally { vi.useRealTimers(); }
  });
});
