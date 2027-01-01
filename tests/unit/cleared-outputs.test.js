import { beforeEach, describe, expect, it } from "vitest";
import { resetClearedOutputs, restoreClearedOutputs } from "../../open-sse/services/clearedOutputs.js";

const CLEARED = "[Old tool result content cleared]";
const results = (...entries) => ({ role: "user", content: entries.map(([id, content]) => ({ type: "tool_result", tool_use_id: id, content })) });
const talk = (...outputs) => ({ messages: [{ role: "user", content: "go" }, ...outputs.map((content, i) => results([`t${i}`, content]))] });
const limits = { maxContextTokens: 1000, maxStore: 500, keepMs: 1000 };

beforeEach(() => resetClearedOutputs());

describe("cleared tool outputs", () => {
  it.each([
    ["text", CLEARED],
    ["blocks", [{ type: "text", text: CLEARED }]],
  ])("sends the history as it was (%s)", (_name, cleared) => {
    const before = talk("first output", [{ type: "text", text: "second" }], "x");
    expect(restoreClearedOutputs(before, "key")).toBeNull();
    const body = talk(cleared, cleared, "x", "new");
    expect(restoreClearedOutputs(body, "key")).toEqual({ restored: 2, released: 0 });
    expect(body).toEqual(talk("first output", [{ type: "text", text: "second" }], "x", "new"));
  });

  it("restores on every later request and keeps the cache marker in place", () => {
    restoreClearedOutputs(talk("out"), "key");
    for (let i = 0; i < 3; i++) {
      const body = talk(CLEARED);
      body.messages[1].content[0].cache_control = { type: "ephemeral" };
      restoreClearedOutputs(body, "key");
      expect(body.messages[1].content[0]).toEqual({ type: "tool_result", tool_use_id: "t0", content: "out", cache_control: { type: "ephemeral" } });
    }
  });

  it("leaves unknown outputs, other keys and expired ones cleared", () => {
    restoreClearedOutputs(talk("out"), "key", { now: 0, limits });
    for (const [owner, now] of [["other", 1], [null, 1], ["key", 5000]]) {
      const body = talk(CLEARED);
      if (now === 5000) restoreClearedOutputs(results(["z", "z"]) && { messages: [results(["z", "z"])] }, "key", { now, limits });
      expect(restoreClearedOutputs(body, owner, { now, limits })).toBeNull();
      expect(body).toEqual(talk(CLEARED));
    }
  });

  it("accepts everything cleared so far once the context is large, and starts over", () => {
    restoreClearedOutputs(talk("a", "b", "c"), "key", { limits });
    expect(restoreClearedOutputs(talk(CLEARED, CLEARED, "c"), "key", { limits, contextTokens: 1000 })).toEqual({ restored: 2, released: 0 });
    const large = talk(CLEARED, CLEARED, "c");
    expect(restoreClearedOutputs(large, "key", { limits, contextTokens: 1001 })).toEqual({ restored: 0, released: 2 });
    expect(large).toEqual(talk(CLEARED, CLEARED, "c"));
    // Smaller again: the released ones stay cleared, a newly cleared one is restored.
    const later = talk(CLEARED, CLEARED, CLEARED);
    expect(restoreClearedOutputs(later, "key", { limits, contextTokens: 400 })).toEqual({ restored: 1, released: 0 });
    expect(later).toEqual(talk(CLEARED, CLEARED, "c"));
  });

  it("does not change the request it was given", () => {
    restoreClearedOutputs(talk("out"), "key");
    const body = talk(CLEARED);
    const { messages } = body;
    const before = structuredClone(messages);
    restoreClearedOutputs(body, "key");
    expect(messages).toEqual(before);
  });

  it("forgets the oldest outputs first", () => {
    restoreClearedOutputs({ messages: [results(["old", "o".repeat(300)])] }, "key", { limits });
    restoreClearedOutputs({ messages: [results(["new", "n".repeat(300)])] }, "key", { limits });
    const body = { messages: [results(["old", CLEARED], ["new", CLEARED])] };
    expect(restoreClearedOutputs(body, "key", { limits })).toEqual({ restored: 1, released: 0 });
    expect(body.messages[0].content[0].content).toBe(CLEARED);
  });
});
