// The conversation breakpoint (last assistant turn) gets a 1h TTL on Anthropic.
// With 5m, a turn on a 300-500K context that ran past 5 minutes, or a short
// pause, expired the entry and the next request rewrote the whole conversation.
import { describe, it, expect } from "vitest";
import { anchorClaudeCache, prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";
import { translateRequest } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

const H1 = { type: "ephemeral", ttl: "1h" };
const M5 = { type: "ephemeral" };
const text = (t, extra = {}) => ({ type: "text", text: t, ...extra });
const tool = (name) => ({ name, description: "d", input_schema: { type: "object", properties: {} } });
const use = (id) => ({ role: "assistant", content: [text("Reading."), { type: "tool_use", id, name: "read_file", input: { path: "a" } }] });
const result = (id) => ({ type: "tool_result", tool_use_id: id, content: "file" });

const loop = () => ({
  model: "claude-fable-5-2",
  max_tokens: 1024,
  system: [text("You are an agent.")],
  tools: [tool("read_file"), tool("run_command")],
  messages: [
    { role: "user", content: [text("Fix the bug.")] },
    use("t1"),
    { role: "user", content: [result("t1")] },
    use("t2"),
    { role: "user", content: [result("t2")] },
  ],
});

const chat = () => ({
  model: "claude-fable-5-2",
  max_tokens: 1024,
  system: [text("You are an agent.")],
  messages: [
    { role: "user", content: [text("Hi")] },
    { role: "assistant", content: [text("Hello.")] },
    { role: "user", content: [text("Explain the bug.")] },
  ],
});

function markerList(body) {
  const out = [];
  (body.system || []).forEach((b, i) => b?.cache_control && out.push([`system[${i}]`, b.cache_control]));
  (body.tools || []).forEach((t, i) => t?.cache_control && out.push([`tools[${i}]`, t.cache_control]));
  (body.messages || []).forEach((m, i) => Array.isArray(m?.content) && m.content.forEach((b, j) => b?.cache_control && out.push([`messages[${i}].${j}`, b.cache_control])));
  return out;
}

// Anthropic rejects a 1h entry that comes after a 5m entry.
function longerTtlsFirst(body) {
  let seenShort = false;
  for (const [, cc] of markerList(body)) {
    if (cc.ttl === "1h" && seenShort) return false;
    if (cc.ttl !== "1h") seenShort = true;
  }
  return true;
}

describe("prepareClaudeRequest: conversation breakpoint TTL", () => {
  it("is 1h on Anthropic, final tool results included", () => {
    const out = prepareClaudeRequest(loop(), "claude");
    expect(markerList(out)).toEqual([
      ["system[0]", H1],
      ["tools[1]", H1],
      ["messages[3].1", H1],
      ["messages[4].0", H1],
    ]);
    expect(longerTtlsFirst(out)).toBe(true);
  });

  it("is 1h on a plain chat turn", () => {
    const out = prepareClaudeRequest(chat(), "claude");
    expect(markerList(out)).toEqual([["system[0]", H1], ["messages[1].0", H1]]);
  });

  it("stays 5m for other Claude-format providers", () => {
    const out = prepareClaudeRequest(loop(), "anthropic-compatible-test");
    expect(markerList(out).find(([at]) => at === "messages[3].1")[1]).toEqual(M5);
  });

  it("gives the same bytes on every call", () => {
    expect(JSON.stringify(prepareClaudeRequest(loop(), "claude"))).toBe(JSON.stringify(prepareClaudeRequest(loop(), "claude")));
  });
});

describe("anchorClaudeCache: conversation breakpoint TTL", () => {
  it("is 1h on Anthropic passthrough", () => {
    const out = anchorClaudeCache(loop(), "claude");
    expect(markerList(out)).toEqual([
      ["system[0]", H1],
      ["tools[1]", H1],
      ["messages[3].1", H1],
      ["messages[4].0", H1],
    ]);
    expect(longerTtlsFirst(out)).toBe(true);
  });

  it("anchors the first turn at 1h when there is no assistant yet", () => {
    const body = { model: "claude-fable-5-2", system: [text("s")], messages: [{ role: "user", content: [text("Start.")] }] };
    const out = anchorClaudeCache(body, "claude");
    expect(markerList(out)).toEqual([["system[0]", H1], ["messages[0].0", H1]]);
  });

  it("keeps 5m without a provider", () => {
    const out = anchorClaudeCache(loop());
    expect(markerList(out).find(([at]) => at === "messages[3].1")[1]).toEqual(M5);
  });
});

describe("OpenAI client (Cursor) to Anthropic", () => {
  const cursorBody = () => ({
    model: "claude-fable-5-2",
    stream: true,
    messages: [
      { role: "system", content: "You are Cursor." },
      { role: "user", content: "Fix the bug." },
      { role: "assistant", content: "Reading.", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{\"path\":\"a\"}" } }] },
      { role: "tool", tool_call_id: "c1", content: "file" },
      { role: "assistant", content: "Again.", tool_calls: [{ id: "c2", type: "function", function: { name: "read_file", arguments: "{\"path\":\"b\"}" } }] },
      { role: "tool", tool_call_id: "c2", content: "file b" },
    ],
    tools: [{ type: "function", function: { name: "read_file", description: "d", parameters: { type: "object", properties: {} } } }],
  });

  it("gets a 1h conversation breakpoint, ordered longest TTL first", () => {
    const out = translateRequest(FORMATS.OPENAI, FORMATS.CLAUDE, "claude-fable-5-2", cursorBody(), true, null, "claude");
    const markers = markerList(out);
    const assistantMarkers = markers.filter(([at]) => out.messages[Number(at.match(/messages\[(\d+)\]/)?.[1])]?.role === "assistant");
    expect(assistantMarkers).toHaveLength(1);
    expect(assistantMarkers[0][1]).toEqual(H1);
    expect(markers.length).toBeLessThanOrEqual(4);
    expect(longerTtlsFirst(out)).toBe(true);
  });
});
