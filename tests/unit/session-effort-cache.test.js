// A changed effort must not touch what the provider has cached already.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepEffortCached, prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";
import { toOpenAIFinish } from "../../open-sse/translator/concerns/finishReason.js";
import { beginSessionRequest, configureSessionStore, flushSessions, resetLiveSessions } from "../../open-sse/services/liveSessions.js";

const MODEL = "claude-opus-5-6";
const user = (t) => ({ role: "user", content: [{ type: "text", text: t }] });
const bot = (t) => ({ role: "assistant", content: [{ type: "text", text: t }] });
const mark = (effort) => ({ role: "system", content: [], output_config: { effort } });
const chat = (turns) => Array.from({ length: turns }, (_, i) => (i ? [bot(`a${i}`), user(`q${i + 1}`)] : [user("q1")])).flat();
function send(effort, messages, { id = "s1", provider = "claude", model = MODEL, ...extra } = {}) {
  const body = { model, thinking: { type: "adaptive" }, output_config: { effort }, messages, ...extra };
  keepEffortCached(body, provider, id);
  return body;
}
const prefix = (a, b) => expect(b.messages.slice(0, a.messages.length)).toEqual(a.messages);

beforeEach(() => resetLiveSessions());

describe("effort change inside a conversation", () => {
  it("leaves requests alone while the effort stays", () => {
    const messages = chat(1);
    expect(send("high", messages)).toMatchObject({ messages, output_config: { effort: "high" } });
    expect(send("high", chat(2)).messages).toEqual(chat(2));
  });

  it("keeps the first level and appends every change once", () => {
    send("high", chat(2));
    const a = send("xhigh", chat(3));
    expect(a.output_config.effort).toBe("high");
    expect(a.messages).toEqual([...chat(3), mark("xhigh")]);
    const b = send("xhigh", chat(4));
    prefix(a, b);
    const c = send("high", chat(5));
    prefix(b, c);
    expect(c.messages.at(-1)).toEqual(mark("high"));
    expect(c.messages.filter((m) => m.role === "system")).toHaveLength(2);
    expect(send("high", chat(5))).toEqual(c);
  });

  it("starts over after compaction, a rewritten history or a cold cache", () => {
    send("high", chat(4)); send("low", chat(5));
    expect(send("low", chat(1)).messages.at(-1)).toEqual(mark("low"));
    resetLiveSessions();
    send("high", chat(4)); send("low", chat(5));
    const rewritten = [...chat(4), bot("x"), bot("y"), bot("z"), user("q")];
    expect(send("low", rewritten)).toMatchObject({ messages: rewritten, output_config: { effort: "low" } });
    vi.useFakeTimers();
    try {
      resetLiveSessions(); send("high", chat(1)); vi.advanceTimersByTime(61 * 60 * 1000);
      expect(send("low", chat(2))).toMatchObject({ messages: chat(2), output_config: { effort: "low" } });
    } finally { vi.useRealTimers(); }
  });

  it("keeps sessions and models apart", () => {
    send("high", chat(1));
    expect(send("low", chat(1), { id: "s2" }).output_config.effort).toBe("low");
    expect(send("low", chat(1), { model: "claude-sonnet-5-6" }).output_config.effort).toBe("low");
    expect(send("high", chat(2)).messages).toEqual(chat(2));
  });

  it("does nothing for other providers, older models and fixed budgets", () => {
    for (const over of [{ provider: "opencode-go" }, { model: "claude-opus-4-8" }, { thinking: { type: "enabled", budget_tokens: 2000 } }, { id: null }]) {
      send("high", chat(1), over);
      expect(send("low", chat(2), over)).toMatchObject({ messages: chat(2), output_config: { effort: "low" } });
    }
  });

  it("puts the compact request's own level last and does not remember it", () => {
    send("high", chat(2));
    const a = send("xhigh", chat(3));
    const compact = send("xhigh", [...chat(4), mark("low")]);
    prefix(a, compact);
    expect(compact.messages.at(-1)).toEqual(mark("low"));
    expect(send("xhigh", chat(4)).messages.filter((m) => m.role === "system")).toEqual([mark("xhigh")]);
  });

  it("survives a restart", () => {
    const rows = new Map();
    const store = { upsertSessions: (list) => list.forEach((s) => rows.set(s.id, structuredClone(s))), loadSessions: () => [...rows.values()], loadInstructions: () => [] };
    configureSessionStore(store);
    send("high", chat(2));
    const a = send("xhigh", chat(3));
    beginSessionRequest({ sessionId: "s1", model: MODEL, provider: "claude", body: { messages: chat(3) } }).end();
    flushSessions(); resetLiveSessions(); configureSessionStore(store);
    prefix(a, send("xhigh", chat(4)));
    resetLiveSessions();
  });
});

describe("output limit of agent requests", () => {
  const prepare = (max_tokens, over = {}, provider = "claude") => prepareClaudeRequest({ model: MODEL, max_tokens, messages: [user("x")], tools: [{ name: "write", input_schema: { type: "object" } }], ...over }, provider).max_tokens;
  it("lifts the 32000 cap for Claude requests with tools only", () => {
    expect(prepare(32000)).toBe(128000);
    expect(prepare(50000)).toBe(50000);
    expect(prepare(32000, { tools: undefined })).toBe(32000);
    expect(prepare(32000, {}, "anthropic-compatible-x")).toBe(32000);
  });

  it("reports a full context window as a cut answer", () => {
    expect(toOpenAIFinish("model_context_window_exceeded", "claude")).toBe("length");
  });
});
