// Live sessions: tracking, drain counter and session instructions that must
// keep the provider-side history append-only (prompt cache, thinking binding).
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  beginSessionRequest, listSessions, getSession, getLiveTimings, sessionKeyFor, startDrain, drainStatus,
  queueInstruction, cancelInstruction, applySessionInstructions, resetLiveSessions,
  configureSessionStore, flushSessions, INSTRUCTION_PREFIX, BROADCAST_TARGET,
} from "../../open-sse/services/liveSessions.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

const claudeTurn1 = () => ({
  messages: [{ role: "user", content: [{ type: "text", text: "Fix the build." }] }],
});
const claudeAfter = (body, ...msgs) => ({ messages: [...structuredClone(body.messages), ...msgs] });
const assistantTool = (id) => ({ role: "assistant", content: [{ type: "tool_use", id, name: "bash", input: { cmd: "make" } }] });
const toolResult = (id) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] });

function memoryStore() {
  const sessions = new Map();
  const instructions = new Map();
  return {
    sessions, instructions,
    upsertSessions(rows) { for (const r of rows) sessions.set(r.id, structuredClone(r)); },
    pruneSessions() {},
    loadSessions() { return [...sessions.values()]; },
    saveInstruction(ins) { instructions.set(ins.id, structuredClone(ins)); },
    getInstruction(id) { return instructions.has(id) ? structuredClone(instructions.get(id)) : null; },
    loadInstructions() { return [...instructions.values()].map((i) => structuredClone(i)); },
  };
}

beforeEach(() => resetLiveSessions());

describe("session tracking", () => {
  it("keys a conversation by key, client, client session and first user turn", () => {
    const a = sessionKeyFor({ apiKeyId: "k1", clientTool: "cursor", clientSessionId: null, body: claudeTurn1() });
    const b = sessionKeyFor({ apiKeyId: "k1", clientTool: "cursor", clientSessionId: null, body: claudeAfter(claudeTurn1(), assistantTool("t1")) });
    const c = sessionKeyFor({ apiKeyId: "k2", clientTool: "cursor", clientSessionId: null, body: claudeTurn1() });
    const d = sessionKeyFor({ apiKeyId: "k1", clientTool: "claude", clientSessionId: "s-1", body: claudeTurn1() });
    const e = sessionKeyFor({ apiKeyId: "k1", clientTool: "claude", clientSessionId: "s-2", body: claudeTurn1() });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(d).not.toBe(e);
    expect(sessionKeyFor({ apiKeyId: "k1", clientTool: "cursor", body: { messages: [] } })).toBeNull();
  });

  it("ignores moving cache markers in the first user turn", () => {
    const marked = { messages: [{ role: "user", content: [{ type: "text", text: "Fix the build.", cache_control: { type: "ephemeral" } }] }] };
    const plain = claudeTurn1();
    expect(sessionKeyFor({ apiKeyId: "k1", clientTool: "claude", clientSessionId: "s", body: marked }))
      .toBe(sessionKeyFor({ apiKeyId: "k1", clientTool: "claude", clientSessionId: "s", body: plain }));
  });

  it("counts requests, usage, cache rewrites and status", () => {
    const h = beginSessionRequest({ sessionId: "s1", apiKeyId: "k1", apiKeyName: "team", clientTool: "cursor", model: "claude-fable-5-2", provider: "claude", effort: "high", body: claudeTurn1() });
    expect(getSession("s1").status).toBe("running");
    expect(drainStatus().inFlight).toBe(1);
    h.usage({ prompt_tokens: 500000, cached_tokens: 100, cache_creation_input_tokens: 499000, completion_tokens: 300 });
    h.usage({ prompt_tokens: 999, completion_tokens: 1 });
    h.end();
    h.end();
    const s = getSession("s1");
    expect(s).toMatchObject({ requests: 1, contextTokens: 500000, cacheWriteTokens: 499000, outputTokens: 300, rewrites: 1, errors: 0, status: "idle", effort: "high", apiKeyName: "team" });
    expect(drainStatus().inFlight).toBe(0);
  });

  it("counts account dispatches and keeps the 10 most recently used accounts across persistence", () => {
    const store = memoryStore();
    configureSessionStore(store);
    const clock = vi.spyOn(Date, "now");
    const now = Date.now();
    const send = (connectionId, offset, provider = "claude") => {
      clock.mockReturnValue(now + offset);
      beginSessionRequest({ sessionId: "s1", provider, connectionId }).end();
    };
    try {
      for (let i = 0; i < 10; i++) send(`account-${i}`, i);
      send("account-0", 10);
      send("account-10", 11, "codex");
      send(null, 12);
      const s = getSession("s1");
      expect(s.connectionId).toBe("account-10");
      expect(Object.keys(s.connections)).toHaveLength(10);
      expect(s.connections["account-1"]).toBeUndefined();
      expect(s.connections["account-0"]).toEqual({ provider: "claude", requests: 2, lastAt: now + 10 });
      expect(s.connections["account-10"]).toEqual({ provider: "codex", requests: 1, lastAt: now + 11 });
      flushSessions();
      resetLiveSessions();
      configureSessionStore(store);
      expect(getSession("s1").connections).toEqual(s.connections);
    } finally {
      clock.mockRestore();
    }
  });

  it("initializes account tracking on older sessions without inventing account history", () => {
    const store = memoryStore();
    store.upsertSessions([{ id: "legacy", lastSeenAt: Date.now(), requests: 7, provider: "claude", connectionId: "old" }]);
    configureSessionStore(store);
    beginSessionRequest({ sessionId: "legacy", provider: "codex", connectionId: "new" }).end();
    expect(getSession("legacy").connections).toEqual({
      new: { provider: "codex", requests: 1, lastAt: expect.any(Number) },
    });
  });

  it("reads the full context from Claude usage, where input excludes the cache", () => {
    const h = beginSessionRequest({ sessionId: "s1", body: claudeTurn1() });
    h.usage({ input_tokens: 2, cache_read_input_tokens: 617488, cache_creation_input_tokens: 589, output_tokens: 666 });
    h.end();
    const s = getSession("s1");
    expect(s.contextTokens).toBe(618079);
    expect(s.cacheReadTokens).toBe(617488);
    expect(s.cacheReadTokens / s.promptTokens).toBeLessThanOrEqual(1);
    expect(s.rewrites).toBe(0);
  });

  it.each([
    ["raw Anthropic", { input_tokens: 2, cache_read_input_tokens: 630646, cache_creation_input_tokens: 1352, output_tokens: 562 }],
    ["stream mix: raw input plus cached_tokens", { prompt_tokens: 2, cached_tokens: 630646, cache_read_input_tokens: 630646, cache_creation_input_tokens: 1352, completion_tokens: 562 }],
    ["stream: prompt_tokens with raw cache fields", { prompt_tokens: 2, cache_read_input_tokens: 630646, cache_creation_input_tokens: 1352, completion_tokens: 562 }],
    ["canonical (cache included)", { prompt_tokens: 632000, cached_tokens: 630646, cache_creation_input_tokens: 1352, completion_tokens: 562 }],
    ["canonical with raw fields kept", { prompt_tokens: 632000, cached_tokens: 630646, cache_read_input_tokens: 630646, cache_creation_input_tokens: 1352, completion_tokens: 562 }],
  ])("counts the same context for %s usage", (_name, usage) => {
    const h = beginSessionRequest({ sessionId: "u", body: claudeTurn1() });
    h.usage(usage);
    h.end();
    const s = getSession("u");
    expect(s.contextTokens).toBe(632000);
    expect(s.cacheReadTokens).toBe(630646);
    expect(s.outputTokens).toBe(562);
  });

  it("records errors and keeps untracked requests in the drain count", () => {
    const h = beginSessionRequest({ sessionId: "s1", body: claudeTurn1() });
    const anon = beginSessionRequest({ sessionId: null, body: claudeTurn1() });
    expect(drainStatus().inFlight).toBe(2);
    h.end({ ok: false });
    anon.end();
    expect(getSession("s1").errors).toBe(1);
    expect(drainStatus().inFlight).toBe(0);
  });

  it("writes dirty sessions to the store and reloads them", () => {
    const store = memoryStore();
    configureSessionStore(store);
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    expect(flushSessions()).toBe(1);
    expect(store.sessions.get("s1").requests).toBe(1);
    resetLiveSessions();
    configureSessionStore(store);
    expect(listSessions().map((s) => s.id)).toEqual(["s1"]);
  });

  it("starts the counters fresh for stored rows with impossible cache numbers", () => {
    const store = memoryStore();
    store.upsertSessions([{ id: "bad", lastSeenAt: Date.now(), startedAt: Date.now(), requests: 9, promptTokens: 100, cacheReadTokens: 5000, cacheWriteTokens: 3, outputTokens: 7, rewrites: 1 }]);
    configureSessionStore(store);
    expect(getSession("bad")).toMatchObject({ requests: 9, promptTokens: 0, cacheReadTokens: 0, rewrites: 0 });
  });

  it("drain flags the process", () => {
    expect(startDrain().draining).toBe(true);
    expect(globalThis.__liveSessions.draining).toBe(true);
  });
});

describe("request timings", () => {
  it.each([true, false])("keeps the dispatched route through overlap and restart (older finishes first: %s)", (olderFirst) => {
    const store = memoryStore();
    configureSessionStore(store);
    const sessionId = "overlap";
    const first = { model: "first", provider: "codex", connectionId: "one" };
    const second = { model: "second", provider: "claude", connectionId: "two" };
    const a = beginSessionRequest({ sessionId, ...first });
    const b = beginSessionRequest({ sessionId, ...second });
    a.speed = "fast";
    a.usage({ prompt_tokens: 110, cached_tokens: 90, completion_tokens: 12 });
    b.usage({ input_tokens: 20, cache_read_input_tokens: 80, output_tokens: 34 });
    for (const handle of olderFirst ? [a, b] : [b, a]) handle.end();
    const check = () => {
      const rows = getLiveTimings(0);
      expect(rows).toHaveLength(2);
      expect(rows.find((t) => t.outTokens === 12)).toMatchObject({ ...first, cacheReadTokens: 90, speed: "fast" });
      expect(rows.find((t) => t.outTokens === 34)).toMatchObject({ ...second, cacheReadTokens: 80, speed: null });
      expect(getLiveTimings(0, { connectionId: "one" })).toHaveLength(1);
      expect(getSession(sessionId)).toMatchObject({ ...second, requests: 2, outputTokens: 46 });
      expect(getSession(sessionId).timings.find((t) => t.outTokens === 12)).toMatchObject(first);
    };
    check();
    flushSessions();
    resetLiveSessions();
    configureSessionStore(store);
    check();
  });

  it("splits a request into upload, wait, router, first token and generation", async () => {
    const { buildTiming } = await import("../../open-sse/services/liveSessions.js");
    const t = buildTiming({
      receivedAt: 1000, dispatchAt: 1000 + 3000 + 120, firstByteAt: 1000 + 3000 + 120 + 2500, endAt: 1000 + 3000 + 120 + 2500 + 10000,
      waitMs: 3000, attempts: 2, uploadMs: 40,
      usage: { input_tokens: 5, cache_read_input_tokens: 500000, cache_creation_input_tokens: 800, output_tokens: 1000 },
    });
    expect(t).toMatchObject({ uploadMs: 40, waitMs: 3000, routerMs: 120, ttftMs: 2500, genMs: 10000, totalMs: 15620, attempts: 2, outTokens: 1000, contextTokens: 500805, tps: 100 });
  });

  it("records a timing per request on the session and summarizes it", async () => {
    const { summarizeTimings } = await import("../../open-sse/services/liveSessions.js");
    const timing = { receivedAt: Date.now() - 50, waitMs: 0, attempts: 1, uploadMs: null };
    const h = beginSessionRequest({ sessionId: "t1", body: claudeTurn1(), startedAt: Date.now() - 40, timing });
    h.usage({ input_tokens: 2, cache_read_input_tokens: 1000, output_tokens: 600 }, { ttftAt: Date.now() });
    h.end();
    const s = getSession("t1");
    expect(s.timings).toHaveLength(1);
    expect(s.timings[0].routerMs).toBeGreaterThanOrEqual(0);
    expect(s.timings[0].ttftMs).toBeGreaterThanOrEqual(0);
    const sum = summarizeTimings(s.timings);
    expect(sum.count).toBe(1);
    expect(sum.routerP50).toBe(s.timings[0].routerMs);
  });

  it("keeps the last 40 timings and leaves failed ones out of the summary", async () => {
    const { summarizeTimings } = await import("../../open-sse/services/liveSessions.js");
    for (let i = 0; i < 45; i++) beginSessionRequest({ sessionId: "t2", body: claudeTurn1() }).end({ ok: i % 2 === 0 });
    const s = getSession("t2");
    expect(s.timings).toHaveLength(40);
    expect(summarizeTimings(s.timings).count).toBe(s.timings.filter((t) => t.ok).length);
  });
});

describe("session instructions", () => {
  const prefix = (t) => `${INSTRUCTION_PREFIX} ${t}`;

  it("delivers once after the newest input, then replays at the same place", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    queueInstruction({ id: "i1", target: "s1", text: "Please start a new chat." });

    const t1 = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    const sent1 = structuredClone(t1);
    expect(applySessionInstructions(sent1, "s1", FORMATS.CLAUDE)).toEqual(["i1"]);
    expect(sent1.messages).toHaveLength(3);
    expect(sent1.messages[2].content.at(-1)).toEqual({ type: "text", text: prefix("Please start a new chat.") });

    // Next turn: the client history is the same plus new messages.
    const t2 = claudeAfter(t1, { role: "assistant", content: [{ type: "text", text: "Done." }] }, { role: "user", content: [{ type: "text", text: "next" }] });
    const sent2 = structuredClone(t2);
    expect(applySessionInstructions(sent2, "s1", FORMATS.CLAUDE)).toEqual([]);
    expect(JSON.stringify(sent2.messages.slice(0, 3))).toBe(JSON.stringify(sent1.messages));
    expect(sent2.messages).toHaveLength(5);
  });

  it("waits for a request that ends with client input", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    queueInstruction({ id: "i1", target: "s1", text: "hi" });
    const prefill = claudeAfter(claudeTurn1(), { role: "assistant", content: [{ type: "text", text: "partial" }] });
    expect(applySessionInstructions(prefill, "s1", FORMATS.CLAUDE)).toEqual([]);
    expect(prefill.messages).toHaveLength(2);
  });

  it("uses a separate user turn for OpenAI clients, never a system message", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    queueInstruction({ id: "i1", target: "s1", text: "hello" });
    const body = { messages: [{ role: "system", content: "sys" }, { role: "user", content: "q" }] };
    applySessionInstructions(body, "s1", FORMATS.OPENAI);
    expect(body.messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
      { role: "user", content: prefix("hello") },
    ]);
  });

  it("broadcast reaches sessions active at send time, not chats opened later", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "old", body: claudeTurn1() }).end();
    queueInstruction({ id: "b1", target: BROADCAST_TARGET, text: "Router restarts in 2 minutes." });
    globalThis.__liveSessions.instructions.get("b1").createdAt -= 1000;
    globalThis.__liveSessions.sessions.get("old").startedAt -= 5000;
    beginSessionRequest({ sessionId: "new", body: claudeTurn1() }).end();

    const a = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    expect(applySessionInstructions(a, "old", FORMATS.CLAUDE)).toEqual(["b1"]);
    const b = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    expect(applySessionInstructions(b, "new", FORMATS.CLAUDE)).toEqual([]);
  });

  it("cancel stops new deliveries but keeps replaying delivered ones", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    beginSessionRequest({ sessionId: "s2", body: claudeTurn1() }).end();
    queueInstruction({ id: "i1", target: BROADCAST_TARGET, text: "x" });
    for (const s of ["s1", "s2"]) globalThis.__liveSessions.sessions.get(s).startedAt -= 5000;
    globalThis.__liveSessions.instructions.get("i1").createdAt -= 1000;
    const t1 = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    applySessionInstructions(structuredClone(t1), "s1", FORMATS.CLAUDE);
    expect(cancelInstruction("i1")).toBe(true);
    const again = structuredClone(t1);
    applySessionInstructions(again, "s1", FORMATS.CLAUDE);
    expect(again.messages[2].content.at(-1).text).toBe(prefix("x"));
    const other = structuredClone(t1);
    expect(applySessionInstructions(other, "s2", FORMATS.CLAUDE)).toEqual([]);
    expect(other.messages[2].content).toHaveLength(1);
  });

  it("retires a delivered instruction when the client history shrinks (compaction)", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    queueInstruction({ id: "i1", target: "s1", text: "x" });
    const t1 = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    applySessionInstructions(structuredClone(t1), "s1", FORMATS.CLAUDE);
    const compacted = { messages: [{ role: "user", content: [{ type: "text", text: "summary" }] }] };
    applySessionInstructions(compacted, "s1", FORMATS.CLAUDE);
    expect(compacted.messages).toHaveLength(1);
    expect(compacted.messages[0].content).toHaveLength(1);
    const longer = claudeAfter(t1, assistantTool("t2"), toolResult("t2"));
    applySessionInstructions(longer, "s1", FORMATS.CLAUDE);
    expect(JSON.stringify(longer)).not.toContain(INSTRUCTION_PREFIX);
  });

  it("orders several instructions at one position the same way every time", () => {
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    queueInstruction({ id: "a", target: "s1", text: "first" });
    queueInstruction({ id: "b", target: "s1", text: "second" });
    globalThis.__liveSessions.instructions.get("a").createdAt -= 10;
    const t1 = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    const s1 = structuredClone(t1);
    applySessionInstructions(s1, "s1", FORMATS.CLAUDE);
    const s2 = structuredClone(t1);
    applySessionInstructions(s2, "s1", FORMATS.CLAUDE);
    expect(s1.messages[2].content.slice(1).map((b) => b.text)).toEqual([prefix("first"), prefix("second")]);
    expect(JSON.stringify(s2)).toBe(JSON.stringify(s1));
  });

  it("survives a restart through the store", () => {
    const store = memoryStore();
    configureSessionStore(store);
    beginSessionRequest({ sessionId: "s1", body: claudeTurn1() }).end();
    flushSessions();
    queueInstruction({ id: "i1", target: "s1", text: "x" });
    const t1 = claudeAfter(claudeTurn1(), assistantTool("t1"), toolResult("t1"));
    const before = structuredClone(t1);
    applySessionInstructions(before, "s1", FORMATS.CLAUDE);

    resetLiveSessions();
    configureSessionStore(store);
    const after = structuredClone(t1);
    applySessionInstructions(after, "s1", FORMATS.CLAUDE);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });

  it("never throws and leaves other formats untouched", () => {
    expect(applySessionInstructions(null, "s1", FORMATS.CLAUDE)).toEqual([]);
    const gemini = { contents: [] };
    expect(applySessionInstructions(gemini, "s1", FORMATS.GEMINI)).toEqual([]);
  });
});

describe("session instructions through the OpenAI to Claude translator", async () => {
  const { translateRequest } = await import("../../open-sse/translator/index.js");
  const cursorTurn = (extra = []) => ({
    model: "claude-fable-5-2",
    stream: true,
    messages: [
      { role: "system", content: "You are Cursor." },
      { role: "user", content: "Fix the bug." },
      { role: "assistant", content: "Reading.", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{\"path\":\"a\"}" } }] },
      { role: "tool", tool_call_id: "c1", content: "file a" },
      ...extra,
    ],
    tools: [{ type: "function", function: { name: "read_file", description: "d", parameters: { type: "object", properties: {} } } }],
  });
  const translate = (body) => translateRequest(FORMATS.OPENAI, FORMATS.CLAUDE, "claude-fable-5-2", body, true, null, "claude");
  const strip = (body) => JSON.parse(JSON.stringify(body, (k, v) => (k === "cache_control" ? undefined : v)));

  it("lands in the conversation, not in the system prompt, and replays byte-identically", () => {
    resetLiveSessions();
    configureSessionStore(memoryStore());
    beginSessionRequest({ sessionId: "cur", body: cursorTurn() }).end();
    queueInstruction({ id: "i1", target: "cur", text: "Start a new chat after this task." });

    const b1 = cursorTurn();
    applySessionInstructions(b1, "cur", FORMATS.OPENAI);
    const out1 = strip(translate(b1));
    expect(JSON.stringify(out1.system)).not.toContain(INSTRUCTION_PREFIX);
    expect(JSON.stringify(out1.messages)).toContain(INSTRUCTION_PREFIX);

    const b2 = cursorTurn([
      { role: "assistant", content: "Again.", tool_calls: [{ id: "c2", type: "function", function: { name: "read_file", arguments: "{\"path\":\"b\"}" } }] },
      { role: "tool", tool_call_id: "c2", content: "file b" },
    ]);
    applySessionInstructions(b2, "cur", FORMATS.OPENAI);
    const out2 = strip(translate(b2));
    expect(JSON.stringify(out2.system)).toBe(JSON.stringify(out1.system));
    expect(JSON.stringify(out2.tools)).toBe(JSON.stringify(out1.tools));
    expect(JSON.stringify(out2.messages.slice(0, out1.messages.length))).toBe(JSON.stringify(out1.messages));
  });
});
