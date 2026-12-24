// Models since Claude 5.5 sign thinking in a new form and return most blocks without
// text. The router took both for invalid and removed all earlier reasoning from every
// request to Anthropic.
import { describe, it, expect } from "vitest";
import { normalizeClaudePassthrough, prepareClaudeRequest, tolerateHistoryEdits } from "../../open-sse/translator/formats/claude.js";
import { isValidClaudeSignature } from "../../open-sse/utils/claudeSignature.js";
import { selectAnthropicBeta } from "../../open-sse/providers/shared.js";
import { DEFAULT_THINKING_CLAUDE_SIGNATURE, DEFAULT_THINKING_GEMINI_CLI_SIGNATURE } from "../../open-sse/config/defaultThinkingSignature.js";

const b64 = (...bytes) => Buffer.from([...bytes, ...new Array(40).fill(7)]).toString("base64");
const SIGNED = b64(0x08, 0x04, 0x12, 0x20);
const MODEL = "claude-opus-5-6";
const BETA = "thinking-binding-controls-2026-08-01";
const silent = () => ({ type: "thinking", thinking: "", signature: SIGNED });
const spoken = () => ({ type: "thinking", thinking: "Reading the file.", signature: SIGNED });
const call = { type: "tool_use", id: "toolu_1", name: "Read", input: {} };
const history = (...blocks) => ({
  model: MODEL,
  max_tokens: 1000,
  thinking: { type: "adaptive" },
  messages: [
    { role: "user", content: [{ type: "text", text: "go" }] },
    { role: "assistant", content: [...blocks, { ...call }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
  ],
});
const types = (body) => body.messages[1].content.map((b) => b.type);

describe("Claude thinking signatures", () => {
  it("accepts the form of current models and the older one", () => {
    for (const sig of [SIGNED, b64(0x08, 0x02, 0x12), DEFAULT_THINKING_CLAUDE_SIGNATURE]) expect(isValidClaudeSignature(sig)).toBe(true);
  });

  it("rejects signatures of other providers", () => {
    for (const sig of [DEFAULT_THINKING_GEMINI_CLI_SIGNATURE, b64(0x0a, 0x04, 0x12), b64(0x08, 0x04, 0x0a), b64(0xdf, 0xce, 0x77), "C", "", null]) expect(isValidClaudeSignature(sig)).toBe(false);
  });
});

describe("earlier reasoning in requests to Anthropic", () => {
  it("passthrough keeps every signed block unchanged, with and without text", () => {
    const out = normalizeClaudePassthrough(history(silent(), spoken()), MODEL, "claude");
    expect(out.messages[1].content).toEqual([silent(), spoken(), call]);
  });

  it("translated clients keep them too", () => {
    const content = prepareClaudeRequest(history(silent(), spoken()), "claude").messages[1].content;
    expect(content.slice(0, 2)).toEqual([silent(), spoken()]);
  });

  it("keeps redacted_thinking of Claude", () => {
    const redacted = { type: "redacted_thinking", data: SIGNED };
    expect(types(normalizeClaudePassthrough(history(redacted), MODEL, "claude"))).toEqual(["redacted_thinking", "tool_use"]);
    expect(types(prepareClaudeRequest(history(redacted), "claude"))).toEqual(["redacted_thinking", "tool_use"]);
  });

  it("still removes blocks another provider left in the history", () => {
    const foreign = [{ type: "thinking", thinking: "x" }, { type: "thinking", thinking: "x", signature: b64(0xdf, 0xce, 0x77) }, { type: "redacted_thinking", data: "x" }];
    expect(types(normalizeClaudePassthrough(history(...foreign), MODEL, "claude"))).toEqual(["tool_use"]);
    expect(types(prepareClaudeRequest(history(...foreign), "claude"))).toEqual(["tool_use"]);
  });

  it("other Claude-format endpoints get all of a history's thinking or none", () => {
    const older = { type: "thinking", thinking: "Reading.", signature: DEFAULT_THINKING_CLAUDE_SIGNATURE };
    expect(types(normalizeClaudePassthrough(history(silent(), spoken()), MODEL, "anthropic-compatible-x"))).toEqual(["tool_use"]);
    expect(types(normalizeClaudePassthrough(history(older), "claude-opus-4-8", "anthropic-compatible-x"))).toEqual(["thinking", "tool_use"]);
    expect(types(prepareClaudeRequest(history(silent()), "anthropic-compatible-x"))).toEqual(["tool_use"]);
  });
});

describe("history changed by the client", () => {
  const thinkingAfter = (over, provider = "claude") => {
    const body = { ...history(silent()), ...over };
    tolerateHistoryEdits(body, provider);
    return body.thinking;
  };
  const DROP = { prefix_mismatch_behavior: "drop_block" };

  it("asks Anthropic to leave out affected blocks instead of failing", () => {
    expect(thinkingAfter({ thinking: { type: "adaptive", display: "omitted" } })).toEqual({ type: "adaptive", display: "omitted", block_binding: DROP });
    for (const model of ["claude-sonnet-5-6", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-2"]) expect(thinkingAfter({ model }).block_binding).toEqual(DROP);
    expect(thinkingAfter({ thinking: undefined })).toEqual({ type: "adaptive", block_binding: DROP });
  });

  it("leaves everything else alone", () => {
    expect(thinkingAfter({ thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "error" } } }).block_binding).toEqual({ prefix_mismatch_behavior: "error" });
    expect(thinkingAfter({ thinking: { type: "between_tools" } })).toEqual({ type: "between_tools" });
    for (const model of ["claude-opus-4-8", "claude-opus-5", "claude-haiku-4-5"]) expect(thinkingAfter({ model })).toEqual({ type: "adaptive" });
    expect(thinkingAfter({}, "opencode-go")).toEqual({ type: "adaptive" });
    expect(thinkingAfter({ thinking: undefined, messages: [{ role: "user", content: "hi" }] })).toBeUndefined();
  });

  it("sends the beta flag only together with the field", () => {
    expect(selectAnthropicBeta(MODEL, { thinking: { type: "adaptive", block_binding: DROP } }).split(",")).toContain(BETA);
    expect(selectAnthropicBeta(MODEL, { thinking: { type: "adaptive" } })).not.toContain(BETA);
  });
});
