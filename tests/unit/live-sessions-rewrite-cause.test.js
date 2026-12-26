import { describe, it, expect, beforeEach } from "vitest";
import { beginSessionRequest, getSession, resetLiveSessions } from "../../open-sse/services/liveSessions.js";

const BIG_WRITE = { input_tokens: 10, cache_read_input_tokens: 14000, cache_creation_input_tokens: 300000, output_tokens: 50 };
const SMALL_WRITE = { input_tokens: 10, cache_read_input_tokens: 300000, cache_creation_input_tokens: 500, output_tokens: 50 };
const EXPIRED = { kind: "stable", idleMs: 2 * 3600 * 1000, settingsChanged: [], connectionChanged: false };
const body = { messages: [{ role: "user", content: "hi" }] };

function run(sessionId, prefix, usage) {
  const h = beginSessionRequest({
    sessionId, apiKeyName: "k", clientTool: "claude", model: "claude-opus-5-6",
    provider: "claude", connectionId: "c1", body, prefix,
  });
  h.usage(usage);
  h.end({ ok: true });
  return getSession(sessionId);
}

beforeEach(() => resetLiveSessions());

describe("session rewrite causes", () => {
  it("recognizes a fully reused prefix even when the appended tool result is larger", async () => {
    const { trackPrefix, resetPrefixTracker } = await import("../../open-sse/services/prefixTracker.js");
    resetPrefixTracker();
    const sessionId = "large-growth";
    const track = (messages) => trackPrefix({ sessionId, body: { messages }, model: "claude-opus-5-6", connectionId: "c1" });
    const first = body.messages;
    run(sessionId, track(first), { input_tokens: 2, cache_read_input_tokens: 40000, cache_creation_input_tokens: 4761 });
    const next = [...first, { role: "assistant", content: "use tool" }, { role: "user", content: "large tool result" }];
    const grown = run(sessionId, track(next), { input_tokens: 2, cache_read_input_tokens: 44761, cache_creation_input_tokens: 56059 });
    expect(grown.rewriteLog.at(-1).cause).toBe("growth");
    const dropped = run(sessionId, track([...next, { role: "user", content: "continue" }]), {
      input_tokens: 2, cache_read_input_tokens: 10000, cache_creation_input_tokens: 99000,
    });
    expect(dropped.rewriteLog.at(-1).cause).toBe("provider");
  });

  it("1. a large write after a long pause records expired and marks the timing entry", () => {
    const h = beginSessionRequest({
      sessionId: "claude:test1", apiKeyName: "k", clientTool: "claude", model: "claude-opus-5-6",
      provider: "claude", connectionId: "c1", body,
      prefix: { kind: "stable", idleMs: 2 * 3600 * 1000, settingsChanged: [], connectionChanged: false },
    });
    h.usage({ input_tokens: 10, cache_read_input_tokens: 14000, cache_creation_input_tokens: 300000, output_tokens: 50 });
    h.end({ ok: true });
    const s = getSession("claude:test1");
    expect(s.rewrites).toBe(1);
    expect(s.rewriteCauses).toEqual({ expired: 1 });
    expect(s.rewriteLog).toHaveLength(1);
    expect(s.rewriteLog[0].cause).toBe("expired");
    expect(s.rewriteLog[0].writeTokens).toBe(300000);
    expect(s.rewriteLog[0].readTokens).toBe(14000);
    expect(s.timings.at(-1).rewrite).toBe("expired");
  });

  it("2. a diverged prefix records an edit with the differing position", () => {
    const s = run("claude:test2", {
      kind: "diverged", idleMs: 1000, where: "messages[2].user[0]:tool_result", sizeBefore: 40000, sizeNow: 35,
    }, BIG_WRITE);
    expect(s.rewriteCauses).toEqual({ edit: 1 });
    expect(s.rewriteLog[0].where).toBe("messages[2].user[0]:tool_result");
  });

  it("3. a small write does not count as a rewrite", () => {
    const s = run("claude:test3", EXPIRED, SMALL_WRITE);
    expect(s.rewriteCauses).toBeUndefined();
    expect(s.rewrites).toBe(0);
  });

  it("4. a large write without prefix records unknown", () => {
    const s = run("claude:test4", undefined, BIG_WRITE);
    expect(s.rewriteCauses).toEqual({ unknown: 1 });
  });

  it("5. the rewrite log keeps the newest 20 entries while causes count all", () => {
    const sessionId = "claude:test5";
    for (let i = 0; i < 25; i++) run(sessionId, EXPIRED, BIG_WRITE);
    const s = getSession(sessionId);
    expect(s.rewriteLog).toHaveLength(20);
    const total = Object.values(s.rewriteCauses).reduce((a, b) => a + b, 0);
    expect(total).toBe(25);
  });
});
