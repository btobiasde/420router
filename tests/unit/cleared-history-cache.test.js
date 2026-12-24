// Kilo Code clears old tool outputs in long conversations. Every pass made the
// router write the whole conversation into Anthropic's cache again.
import { describe, it, expect, beforeEach } from "vitest";
import { prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";
import { anchorClearedHistory } from "../../open-sse/services/clearedHistoryCache.js";

const MODEL = "claude-opus-5-6";
const CLEARED = "[Old tool result content cleared]";
const SESSION = "kilocode:test";

const round = (n, cleared) => [
  { role: "assistant", content: [{ type: "text", text: `Step ${n}` }, { type: "tool_use", id: `toolu_${n}`, name: "read", input: { n } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: [{ type: "text", text: n <= cleared ? CLEARED : `output ${n}` }] }] },
];
const request = (rounds, cleared, extra = []) => ({
  model: MODEL,
  max_tokens: 1000,
  system: [{ type: "text", text: "You are an agent." }],
  tools: [{ name: "read", input_schema: { type: "object" } }, { name: "write", input_schema: { type: "object" } }],
  messages: [{ role: "user", content: [{ type: "text", text: "Go" }] }, ...Array.from({ length: rounds }, (_, i) => round(i + 1, cleared)).flat(), ...extra],
});
const send = (body, session = SESSION) => {
  const out = prepareClaudeRequest(body, "claude");
  anchorClearedHistory(out, session);
  return out;
};
const markers = (body) => [
  ...body.tools.filter((t) => t.cache_control).map((t) => `tool:${t.name}`),
  ...body.system.filter((b) => b.cache_control).map(() => "system"),
  ...body.messages.flatMap((m) => m.content.filter((b) => b.cache_control).map((b) => b.tool_use_id || b.id || b.text)),
];
const prefixTo = (body, id) => {
  const blocks = body.messages.flatMap((m) => m.content);
  return JSON.stringify(blocks.slice(0, blocks.findIndex((b) => b.tool_use_id === id) + 1), (k, v) => (k === "cache_control" ? undefined : v));
};

beforeEach(() => globalThis.__clearedHistoryEnds.clear());

describe("breakpoints of a history with cleared tool outputs", () => {
  it("leaves a conversation without cleared outputs alone", () => {
    const plain = prepareClaudeRequest(request(6, 0), "claude");
    expect(send(request(6, 0))).toEqual(plain);
  });

  it("marks the end of the cleared part and the newest results", () => {
    expect(markers(send(request(10, 4)))).toEqual(["tool:write", "system", "toolu_4", "toolu_10"]);
  });

  it("reads at the previous end when more outputs were cleared", () => {
    const before = send(request(10, 4));
    const after = send(request(11, 8));
    expect(markers(after)).toEqual(["system", "toolu_4", "toolu_8", "toolu_11"]);
    expect(prefixTo(after, "toolu_4")).toBe(prefixTo(before, "toolu_4"));
    expect(markers(send(request(12, 8)))).toEqual(["tool:write", "system", "toolu_8", "toolu_12"]);
  });

  it("reports only the first request after more outputs were cleared", () => {
    const report = (rounds, cleared) => anchorClearedHistory(prepareClaudeRequest(request(rounds, cleared), "claude"), SESSION);
    expect([report(9, 0), report(10, 4), report(11, 8), report(12, 8)]).toEqual([false, false, true, false]);
  });

  it("gives a retry of the same request the same breakpoints", () => {
    send(request(10, 4));
    const first = send(request(11, 8));
    expect(send(request(11, 8))).toEqual(first);
  });

  it("keeps the last assistant turn marked when the request ends with a user message", () => {
    const next = [{ role: "assistant", content: [{ type: "text", text: "Done" }] }, { role: "user", content: [{ type: "text", text: "Next" }] }];
    expect(markers(send(request(10, 4, next)))).toEqual(["tool:write", "system", "toolu_4", "Done"]);
    expect(markers(send(request(11, 8, next)))).toEqual(["system", "toolu_4", "toolu_8", "Done"]);
  });

  it("marks the last cleared block of a message that is only partly cleared", () => {
    const body = request(3, 2);
    body.messages.splice(1, 2, { role: "assistant", content: [1, 91].map((n) => ({ type: "tool_use", id: `toolu_${n}`, name: "read", input: {} })) }, {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_1", content: CLEARED }, { type: "tool_result", tool_use_id: "toolu_91", content: "kept" }],
    });
    body.messages[4].content[0].content = "kept";
    expect(markers(send(body))).toEqual(["tool:write", "system", "toolu_1", "toolu_3"]);
  });

  it("starts over after a compaction and keeps conversations apart", () => {
    send(request(10, 4));
    send(request(2, 0));
    expect(markers(send(request(11, 8)))).toEqual(["tool:write", "system", "toolu_8", "toolu_11"]);
    expect(markers(send(request(11, 9), "kilocode:other"))).toEqual(["tool:write", "system", "toolu_9", "toolu_11"]);
  });

  it("never sends more than four breakpoints", () => {
    for (const [rounds, cleared] of [[5, 1], [9, 5], [14, 9], [15, 14], [16, 15]]) expect(markers(send(request(rounds, cleared))).length).toBeLessThanOrEqual(4);
  });
});
