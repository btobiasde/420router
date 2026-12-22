import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compressWithHeadroom, isHeadroomPhantomSavings, resetHeadroomReplay, headroomReplayStats, SKIP_NO_FRESH_OUTPUT } from "../../open-sse/rtk/headroom.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

// Anthropic caches a byte-exact prefix and the client resends its raw history
// every turn. Measured 2026-11-21: requests Headroom had rewritten dropped from
// ~99% to ~60% cache read. Cache-safe mode compresses only the newest tool
// output and replays that exact text on every later turn.

const LOG = "log line\n".repeat(400);
const OPTS = { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.CLAUDE, cacheSafe: true };

function turn1() {
  return {
    model: "claude-opus-5-5",
    system: [{ type: "text", text: "You are a coding agent.", cache_control: { type: "ephemeral" } }],
    messages: [
      { role: "user", content: [{ type: "text", text: "run the tests" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { cmd: "npm test" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `FIRST ${LOG}` }] },
    ],
  };
}

function turn2() {
  const body = turn1();
  body.messages.push(
    { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Bash", input: { cmd: "npm run lint" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: `SECOND ${LOG}` }] },
  );
  return body;
}

// Shrinks every message it is allowed to touch; ignores frozen_message_count on
// purpose so the router's own guard is what keeps history intact.
function proxy() {
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const sent = JSON.parse(init.body);
    calls.push(sent);
    return new Response(JSON.stringify({
      messages: sent.messages.map((m) => ({ ...m, content: typeof m.content === "string" && m.content.length > 100 ? `${m.content.slice(0, 12)}[compressed]` : m.content })),
      tokens_before: 2000,
      tokens_after: 200,
      tokens_saved: 1800,
    }), { status: 200 });
  });
  return calls;
}

beforeEach(() => resetHeadroomReplay());
afterEach(() => vi.restoreAllMocks());

describe("headroom cache-safe mode", () => {
  it("compresses only the tool output since the last assistant reply", async () => {
    const calls = proxy();
    const body = turn2();
    const diagnostics = {};
    expect(await compressWithHeadroom(body, { ...OPTS, diagnostics })).not.toBeNull();
    expect(body.system[0].text).toBe("You are a coding agent.");
    expect(body.messages[2].content[0].content).toBe(`FIRST ${LOG}`);
    expect(body.messages[4].content[0].content).toBe("SECOND log l[compressed]");
    expect(isHeadroomPhantomSavings({ tokens_saved: 1800 }, diagnostics)).toBe(false);

    const sent = calls[0];
    expect(sent.messages.map((m) => m.role)).toEqual(["assistant", "tool"]);
    expect(sent.config.frozen_message_count).toBe(1);
    expect(JSON.stringify(sent)).not.toContain("FIRST");
  });

  it("replays the same compressed text on the next turn, byte for byte", async () => {
    proxy();
    const first = turn1();
    await compressWithHeadroom(first, OPTS);
    const compressed = first.messages[2].content[0].content;
    expect(compressed).toBe("FIRST log li[compressed]");

    const second = turn2();
    await compressWithHeadroom(second, OPTS);
    expect(second.messages[2].content[0].content).toBe(compressed);
    expect(JSON.stringify(second.messages.slice(0, 3))).toBe(JSON.stringify(first.messages));
  });

  it("keeps replaying when the proxy is down", async () => {
    proxy();
    await compressWithHeadroom(turn1(), OPTS);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));

    const second = turn2();
    const diagnostics = {};
    expect(await compressWithHeadroom(second, { ...OPTS, diagnostics })).toBeNull();
    expect(second.messages[2].content[0].content).toBe("FIRST log li[compressed]");
    expect(second.messages[4].content[0].content).toBe(`SECOND ${LOG}`);
    expect(diagnostics.replayed).toBe(1);
  });

  it("does not call the proxy when the newest turn has no tool output", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const body = turn1();
    body.messages.push(
      { role: "assistant", content: [{ type: "text", text: "All green." }] },
      { role: "user", content: [{ type: "text", text: "thanks" }] },
    );
    const diagnostics = {};
    expect(await compressWithHeadroom(body, { ...OPTS, diagnostics })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(diagnostics.reason).toBe(SKIP_NO_FRESH_OUTPUT);
  });

  it("never stores text that did not shrink", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => new Response(JSON.stringify({
      messages: JSON.parse(init.body).messages.map((m) => ({ ...m, content: typeof m.content === "string" ? `${m.content} extra` : m.content })),
      tokens_saved: 5,
    }), { status: 200 }));
    const body = turn1();
    const diagnostics = {};
    await compressWithHeadroom(body, { ...OPTS, diagnostics });
    expect(body.messages[2].content[0].content).toBe(`FIRST ${LOG}`);
    expect(headroomReplayStats().entries).toBe(0);
    expect(isHeadroomPhantomSavings({ tokens_saved: 5 }, diagnostics)).toBe(true);
  });

  it("replays by content within a conversation, even when positions shift", async () => {
    proxy();
    await compressWithHeadroom(turn1(), OPTS);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
    const shifted = turn2();
    shifted.messages.splice(1, 0, { role: "assistant", content: [{ type: "text", text: "on it" }] }, { role: "user", content: [{ type: "text", text: "go" }] });
    await compressWithHeadroom(shifted, OPTS);
    expect(shifted.messages[4].content[0].content).toBe("FIRST log li[compressed]");
  });

  it("does not leak a compression into another conversation", async () => {
    proxy();
    await compressWithHeadroom(turn1(), OPTS);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
    const other = turn1();
    other.messages[0].content[0].text = "a different task";
    await compressWithHeadroom(other, OPTS);
    expect(other.messages[2].content[0].content).toBe(`FIRST ${LOG}`);
  });

  it("size limit counts only the part sent for compression", async () => {
    const calls = proxy();
    const body = turn2();
    body.messages[2].content[0].content = "x".repeat(600 * 1024);
    await compressWithHeadroom(body, { ...OPTS, maxPayloadBytes: 64 * 1024 });
    expect(calls).toHaveLength(1);
  });

  it("legacy mode (cacheSafe off) still sends the whole conversation", async () => {
    const calls = proxy();
    await compressWithHeadroom(turn2(), { ...OPTS, cacheSafe: false });
    expect(calls[0].messages.length).toBe(6);
    expect(calls[0].config?.frozen_message_count).toBeUndefined();
  });
});
