// A conversation with Anthropic through chatCore, against a stand-in that keeps to the
// documented rules for message threads and puts the conversation together itself.
import { beforeEach, describe, expect, it, vi } from "vitest";

const recorded = vi.hoisted(() => []);
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: (e) => { recorded.push(e); } }));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(), appendRequestLog: vi.fn(async () => {}), saveRequestDetail: vi.fn(async () => {}), saveRequestUsage: vi.fn(async () => {}),
}));
const upstream = vi.hoisted(() => ({ fetch: null }));
vi.mock("../../open-sse/utils/proxyFetch.js", async (original) => ({ ...(await original()), proxyAwareFetch: (...args) => upstream.fetch(...args) }));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");
const { resetUpstreamThreads } = await import("../../open-sse/services/upstreamThreads.js");
const { resetRemovedMedia, REMOVED_NOTE } = await import("../../open-sse/services/removedMedia.js");

const BETA = "message-threads-2026-08-12";
const FIXED = ["model", "tool_choice", "thinking", "context_management", "output_config", "cache_control"];
// Without cache markers, and a plain string as the text block it stands for.
const clean = (value) => JSON.parse(JSON.stringify(value, (key, v) => {
  if (key === "cache_control") return undefined;
  return key === "content" && typeof v === "string" ? [{ type: "text", text: v }] : v;
}));
const markers = (value) => (JSON.stringify(value ?? null).match(/"cache_control"/g) || []).length;

let threads, sent, conversations, answers, fail;
const reject = (status, code, message = code) => Response.json({ type: "error", error: { type: status === 404 ? "not_found_error" : "invalid_request_error", message, ...(code ? { details: { error_code: code } } : {}) } }, { status });

upstream.fetch = async (_url, { headers, body }) => {
  const request = JSON.parse(body);
  const betas = headers["Anthropic-Beta"].split(",");
  sent.push({ kind: request.thread?.type || "plain", messages: request.messages.length, chars: body.length, hint: headers["anthropic-routing-hint"], betas, request });
  const forced = fail?.(request, sent.length);
  if (forced) return forced;
  let conversation;
  if (!request.thread) {
    conversation = { system: request.system, tools: request.tools, messages: request.messages };
  } else {
    if (!betas.includes(BETA)) return reject(400, null, "thread: Extra inputs are not permitted");
    const identity = JSON.stringify([FIXED.map((key) => request[key]), [...betas].sort()]);
    if (request.thread.type === "create") {
      conversation = { identity, system: request.system, tools: request.tools, messages: request.messages };
    } else {
      if ("system" in request || "tools" in request) return reject(400, null, "system and tools are not allowed on continue");
      const known = threads.get(request.thread.previous_message_id);
      if (!known) return reject(404, "thread_not_found");
      if (known.continued) return reject(400, "thread_already_continued");
      if (known.identity !== identity) return reject(400, "thread_fingerprint_mismatch");
      if (request.messages[0]?.role === "assistant") return reject(400, null, "unexpected assistant message");
      known.continued = true;
      conversation = { ...known, continued: false, messages: [...known.messages, ...request.messages] };
    }
    if (markers(conversation.system) + markers(conversation.tools) + markers(request.messages) > 4) return reject(400, "thread_unsupported_request");
  }
  conversations.push(clean({ system: conversation.system, tools: conversation.tools, messages: conversation.messages }));
  const n = conversations.length;
  const content = answers(n);
  const id = `msg_${n}`;
  if (request.thread) threads.set(id, { ...conversation, messages: [...conversation.messages, { role: "assistant", content }] });
  const events = [
    { type: "message_start", message: { id, type: "message", role: "assistant", model: request.model, content: [], usage: { input_tokens: 1, output_tokens: 1 } } },
    ...content.flatMap((block, index) => [
      { type: "content_block_start", index, content_block: block.type === "tool_use" ? { ...block, input: {} } : { ...block, [block.type]: "", signature: undefined } },
      ...(block.type === "tool_use" ? [{ type: "input_json_delta", partial_json: JSON.stringify(block.input) }] : block.type === "text" ? [{ type: "text_delta", text: block.text }] : [{ type: "signature_delta", signature: block.signature }]).map((delta) => ({ type: "content_block_delta", index, delta })),
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream", "anthropic-routing-hint": `region-${n}` } });
};

const big = "x".repeat(600_000);
// Claude Code sends a recap and a compact with other betas than the conversation.
const MAIN = { betas: ["afk-mode-2026-01-31"] };
const ASIDE = { betas: ["fallback-credit-2026-06-01"] };
const EFFORT_BETA = "mid-conversation-output-config-2026-07-01";
const COMPACT = "Your task is to create a detailed summary of the conversation so far.";
const say = (text) => ({ role: "user", content: [{ type: "text", text }] });
const SIGNATURE = Buffer.concat([Buffer.from([0x08, 0x09, 0x12]), Buffer.alloc(200, 7)]).toString("base64");
const session = (over = {}) => {
  const body = {
    model: "claude-opus-5-6", max_tokens: 1000, stream: true,
    system: [{ type: "text", text: "x-anthropic-billing-header: cc_version=2; cch=1;" }, { type: "text", text: "You are Claude Code", cache_control: { type: "ephemeral" } }],
    tools: [{ name: "Bash", input_schema: { type: "object" } }],
    thinking: { type: "adaptive" }, output_config: { effort: "high" },
    context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] },
    messages: [{ role: "user", content: [{ type: "text", text: big }] }],
    ...over,
  };
  const id = `s${Math.random()}`;
  return {
    body,
    async turn(add = null, { connectionId = "c1", betas = [] } = {}) {
      if (add) body.messages.push(...add);
      const result = await handleChatCore({
        body: structuredClone(body), modelInfo: { provider: "claude", model: body.model }, credentials: { accessToken: "sk-ant-oat-x" }, connectionId, apiKey: "k",
        sourceFormatOverride: "claude", liveSession: { id, apiKeyId: "key1" },
        clientRawRequest: { endpoint: "/v1/messages", headers: { "user-agent": "claude-cli/2.1.354 (external, cli)", "anthropic-beta": ["claude-code-20250219", ...betas].join(",") }, body: structuredClone(body) },
        log: { info: (tag, text) => { if (tag === "THREAD" || tag === "MEDIA") lines.push(text); }, warn() {}, debug() {}, error() {}, line() {}, errorLine() {} },
      });
      if (!result.success) return result;
      const text = await result.response.text();
      body.messages.push({ role: "assistant", content: structuredClone(answers(conversations.length)) });
      return { success: true, text };
    },
    // A request about the conversation that does not stay in it.
    async aside(add, options) {
      const { messages } = body;
      body.messages = [...messages];
      const result = await this.turn(add, options);
      body.messages = messages;
      return result;
    },
    results: (...content) => [{ role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${conversations.length}`, content: content.length ? content : [{ type: "text", text: `out ${conversations.length}` }] }] }],
  };
};
const lines = [];
const kinds = () => sent.map((s) => s.kind);

beforeEach(() => {
  threads = new Map(); sent = []; conversations = []; fail = null; lines.length = 0; recorded.length = 0;
  answers = (n) => [{ type: "thinking", thinking: "", signature: SIGNATURE }, { type: "text", text: `step ${n}` }, { type: "tool_use", id: `toolu_${n}`, name: "Bash", input: { command: `ls ${n}` } }];
  resetUpstreamThreads(); resetRemovedMedia();
});

// What Anthropic puts together must be what a request without threads would have sent.
async function expectSameAsPlain(run) {
  await run();
  const threaded = conversations;
  process.env.UPSTREAM_THREADS = "off";
  try {
    threads = new Map(); sent = []; conversations = []; fail = null; resetRemovedMedia();
    await run();
    expect(kinds().every((kind) => kind === "plain")).toBe(true);
    expect(threaded.at(-1)).toEqual(conversations.at(-1));
  } finally { delete process.env.UPSTREAM_THREADS; }
}

describe("message threads to Anthropic", () => {
  it("sends only the new messages after the first turn", async () => {
    await expectSameAsPlain(async () => {
      const s = session();
      await s.turn();
      await s.turn(s.results());
      await s.turn(s.results());
      if (process.env.UPSTREAM_THREADS) return;
      expect(kinds()).toEqual(["create", "continue", "continue"]);
      expect(sent[1]).toMatchObject({ messages: 1, hint: "region-1" });
      expect(sent[2].hint).toBe("region-2");
      expect(sent[1].chars).toBeLessThan(3000);
      expect(markers(sent[1].request.messages)).toBeGreaterThan(0);
    });
  });

  it("handles plain prompts, reminders and effort changes", async () => {
    await expectSameAsPlain(async () => {
      const s = session();
      await s.turn();
      await s.turn([...s.results(), { role: "user", content: "and now?" }]);
      s.body.output_config = { effort: "low" };
      await s.turn(s.results());
      await s.turn(s.results());
      if (!process.env.UPSTREAM_THREADS) expect(kinds()).toEqual(["create", "continue", "continue", "continue"]);
    });
  });

  it("keeps the thread for the next turn when the client asks for a recap in between", async () => {
    await expectSameAsPlain(async () => {
      const s = session();
      await s.turn(null, MAIN); await s.turn(s.results(), MAIN);
      const next = s.results();
      await s.aside([...next, say("Recap in under 40 words.")], ASIDE);
      await s.turn(next, MAIN);
      if (!process.env.UPSTREAM_THREADS) expect(kinds()).toEqual(["create", "continue", "create", "continue"]);
    });
    expect(lines.filter((line) => line.includes("sent all")).at(-1)).toBe(
      "claude/claude-opus-5-6 | sent all 6 messages: other betas than the thread (+fallback-credit-2026-06-01 -afk-mode-2026-01-31)");
  });

  it("continues for a compact, with the betas of the thread", async () => {
    await expectSameAsPlain(async () => {
      const s = session();
      await s.turn(null, MAIN); await s.turn(s.results(), MAIN);
      await s.aside([...s.results(), say(COMPACT)], ASIDE);
      if (process.env.UPSTREAM_THREADS) return;
      expect(kinds()).toEqual(["create", "continue", "continue"]);
      expect(sent[2].request.messages.at(-1)).toEqual({ role: "system", content: [], output_config: { effort: "low" } });
      expect(sent[2].betas).toEqual(sent[0].betas);
    });
  });

  it("sends everything for a compact that leaves the last answer out", async () => {
    await expectSameAsPlain(async () => {
      const s = session();
      await s.turn(null, MAIN); await s.turn(s.results(), MAIN);
      s.body.messages.pop();
      s.body.messages.at(-1).content.push(...say(COMPACT).content);
      await s.turn(null, ASIDE);
      if (!process.env.UPSTREAM_THREADS) expect(kinds()).toEqual(["create", "continue", "create"]);
    });
  });

  it("continues after a prompt that was a block first and is a string later", async () => {
    const s = session();
    await s.turn();
    await s.turn([...s.results(), { role: "user", content: [{ type: "text", text: "and now?", cache_control: { type: "ephemeral" } }] }]);
    s.body.messages[3].content = "and now?";
    await s.turn(s.results());
    expect(kinds()).toEqual(["create", "continue", "continue"]);
  });

  it("starts over when an earlier message, the tools or the account change", async () => {
    const s = session();
    await s.turn(); await s.turn(s.results());
    s.body.messages[0].content[0].text = `y${big}`;
    await s.turn(s.results());
    s.body.tools.push({ name: "Read", input_schema: { type: "object" } });
    await s.turn(s.results());
    await s.turn(s.results(), { connectionId: "c2" });
    expect(kinds()).toEqual(["create", "continue", "create", "create", "create"]);
    // The first message identifies the conversation, so changing it looks like a new one.
    expect(lines.filter((line) => line.includes("sent all"))).toEqual([
      expect.stringMatching(/sent all 1 messages: first request of conversation/), expect.stringMatching(/sent all 5 messages: first request of conversation/),
      "claude/claude-opus-5-6 | sent all 7 messages: tools changed", expect.stringMatching(/first request/),
    ]);
  });

  it("says why a known conversation starts over", async () => {
    const s = session();
    await s.turn(); await s.turn(s.results());
    s.body.messages[2].content[0].content[0].text = "edited";
    await s.turn(s.results());
    s.body.messages.at(-1).content[1].text = "other words";
    await s.turn(s.results());
    s.body.output_config = { effort: "high", task_budget: 1 };
    await s.turn(s.results());
    expect(lines.filter((line) => line.includes("sent all")).map((line) => line.split(": ")[1]).slice(1)).toEqual([
      "messages[2] of 3 changed", "answer came back changed", "output_config changed",
    ]);
  });

  it("replays the conversation when the thread is gone", async () => {
    await expectSameAsPlain(async () => {
      const s = session();
      await s.turn(); await s.turn(s.results());
      threads.clear();
      expect(await s.turn(s.results())).toMatchObject({ success: true });
      await s.turn(s.results());
      if (!process.env.UPSTREAM_THREADS) expect(kinds()).toEqual(["create", "continue", "continue", "create", "continue"]);
    });
    expect(recorded).toEqual([]);
  });

  it.each([
    ["a network error", () => { throw new TypeError("fetch failed"); }],
    ["a server error", () => Response.json({ type: "error", error: { type: "api_error", message: "x" } }, { status: 502 })],
  ])("repeats the same small request after %s", async (_name, failure) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    try {
      const s = session();
      await s.turn();
      let failed = false;
      fail = (request) => (request.thread?.type === "continue" && !failed ? (failed = true, failure()) : null);
      expect(await s.turn(s.results())).toMatchObject({ success: true });
      await s.turn(s.results());
      expect(kinds()).toEqual(["create", "continue", "continue", "continue"]);
      expect(sent[2]).toMatchObject({ hint: "region-1", chars: sent[1].chars });
    } finally { vi.useRealTimers(); }
  });

  it("sends everything without a thread after any other refusal of a turn", async () => {
    const s = session();
    await s.turn();
    fail = (request) => (request.thread?.type === "continue" ? reject(400, null, "messages: something else") : null);
    expect(await s.turn(s.results())).toMatchObject({ success: true });
    expect(kinds()).toEqual(["create", "continue", "plain"]);
    expect(recorded).toEqual([]);
  });

  it("stops asking for a while when the account cannot use threads", async () => {
    const s = session();
    fail = (request) => (request.thread ? reject(400, "thread_unsupported_request") : null);
    await s.turn(); await s.turn(s.results());
    expect(kinds()).toEqual(["create", "plain", "plain"]);
    expect(sent.at(-1).request).not.toHaveProperty("thread");
    expect(lines.at(-1)).toContain("not used: paused after a refusal");
  });

  it("does without its own betas when the API does not take them", async () => {
    const s = session();
    fail = (request) => (request.thread ? reject(400, null, `Unexpected value(s) \`${EFFORT_BETA}\` for the \`anthropic-beta\` header.`) : null);
    expect(await s.turn()).toMatchObject({ success: true });
    expect(kinds()).toEqual(["create", "plain"]);
    expect(sent.map(({ betas }) => betas.includes(EFFORT_BETA))).toEqual([true, false]);
  });

  it("reports an error that has nothing to do with the thread once", async () => {
    const s = session();
    fail = () => reject(400, null, "prompt is too long: 1100000 tokens > 1000000 maximum");
    expect(await s.turn()).toMatchObject({ success: false, status: 400 });
    expect(kinds()).toEqual(["create"]);
    expect(recorded).toHaveLength(1);
  });

  it("does not continue an answer that never finished", async () => {
    const s = session();
    const { fetch } = upstream;
    upstream.fetch = async (...args) => {
      const text = await (await fetch(...args)).text();
      return new Response(text.slice(0, text.indexOf("event: message_delta")), { headers: { "content-type": "text/event-stream" } });
    };
    await s.turn();
    upstream.fetch = fetch;
    await s.turn(s.results());
    expect(kinds()).toEqual(["create", "create"]);
  });

  it("never continues for a client that leaves the thinking out", async () => {
    const s = session();
    for (let i = 0; i < 3; i++) {
      await s.turn(i ? s.results() : null);
      s.body.messages.at(-1).content.shift();
    }
    expect(kinds()).toEqual(["create", "create", "create"]);
    expect(lines.at(-1)).toContain("answer came back changed");
  });

  it("leaves small conversations alone", async () => {
    const s = session({ messages: [{ role: "user", content: "hi" }] });
    await s.turn(); await s.turn(s.results());
    expect(kinds()).toEqual(["plain", "plain"]);
  });

  it("continues although the client has left an old screenshot out", async () => {
    const s = session();
    const shot = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBOR".repeat(5000) } };
    await s.turn();
    await s.turn(s.results({ type: "text", text: "saved" }, shot));
    s.body.messages[2].content[0].content[1] = { type: "text", text: REMOVED_NOTE };
    await s.turn(s.results());
    expect(kinds()).toEqual(["create", "continue", "continue"]);
    expect(conversations.at(-1).messages[2].content[0].content[1]).toEqual(shot);
    expect(lines.some((line) => line.includes("1 removed image(s) back in place"))).toBe(true);
  });
});
