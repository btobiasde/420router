import { describe, expect, it } from "vitest";
import { claudeSseToMessage } from "../../open-sse/handlers/chatCore/claudeSseToMessage.js";

// Non-streaming Claude requests are streamed upstream (a long Fable turn sent
// no headers for >180 s and hit the header timeout). The rebuilt JSON must be
// exactly what Anthropic returns for a non-streaming call.

const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

const STREAM = [
  ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-fable-5-2", content: [], stop_reason: null, usage: { input_tokens: 4, cache_read_input_tokens: 900000, cache_creation_input_tokens: 2000, output_tokens: 1 } } }),
  ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
  ev("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "Let me " } }),
  ev("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "check." } }),
  ev("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "sig-abc" } }),
  ev("content_block_stop", { index: 0 }),
  ev("content_block_start", { index: 1, content_block: { type: "text", text: "" } }),
  ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "Running " } }),
  ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "tests." } }),
  ev("content_block_stop", { index: 1 }),
  ev("content_block_start", { index: 2, content_block: { type: "tool_use", id: "toolu_1", name: "Bash", input: {} } }),
  ev("content_block_delta", { index: 2, delta: { type: "input_json_delta", partial_json: '{"command":' } }),
  ev("content_block_delta", { index: 2, delta: { type: "input_json_delta", partial_json: '"npm test"}' } }),
  ev("content_block_stop", { index: 2 }),
  ev("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 10706 } }),
  ev("message_stop", {}),
].join("");

describe("rebuilding a Claude message from its stream", () => {
  it("keeps every block in order, with the thinking signature and the tool input", () => {
    const msg = claudeSseToMessage(STREAM);
    expect(msg.id).toBe("msg_1");
    expect(msg.model).toBe("claude-fable-5-2");
    expect(msg.content).toEqual([
      { type: "thinking", thinking: "Let me check.", signature: "sig-abc" },
      { type: "text", text: "Running tests." },
      { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm test" } },
    ]);
    expect(msg.stop_reason).toBe("tool_use");
  });

  it("merges usage: cache counts from the start, output tokens from the end", () => {
    const msg = claudeSseToMessage(STREAM);
    expect(msg.usage.cache_read_input_tokens).toBe(900000);
    expect(msg.usage.cache_creation_input_tokens).toBe(2000);
    expect(msg.usage.output_tokens).toBe(10706);
  });

  it("passes redacted thinking through unchanged", () => {
    const raw = [
      ev("message_start", { message: { id: "m", role: "assistant", content: [], usage: { input_tokens: 1, output_tokens: 1 } } }),
      ev("content_block_start", { index: 0, content_block: { type: "redacted_thinking", data: "opaque" } }),
      ev("content_block_stop", { index: 0 }),
      ev("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } }),
    ].join("");
    expect(claudeSseToMessage(raw).content).toEqual([{ type: "redacted_thinking", data: "opaque" }]);
  });

  it("returns the upstream error when the stream fails mid-way", () => {
    const raw = ev("message_start", { message: { id: "m", content: [] } }) + ev("error", { error: { type: "overloaded_error", message: "Overloaded" } });
    expect(claudeSseToMessage(raw)).toEqual({ error: { type: "overloaded_error", message: "Overloaded" } });
  });

  it("returns null for a body that is not a Claude stream", () => {
    expect(claudeSseToMessage("data: {\"choices\":[]}\n\n")).toBeNull();
  });
});
