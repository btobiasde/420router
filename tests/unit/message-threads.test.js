import { beforeEach, describe, expect, it } from "vitest";
import { messageThreadStats, openMessageThread, resetMessageThreads } from "../../open-sse/services/messageThreads.js";
import { answerKey } from "../../open-sse/utils/claudeStreamObserver.js";

const BETA = "message-threads-2026-08-12";
const headers = () => new Headers({ "anthropic-beta": `effort-2025-11-24,${BETA}`, authorization: "Bearer k" });
const events = (id, content, stop = "tool_use") => [
  { type: "message_start", message: { id, type: "message", role: "assistant", content: [], usage: {} } },
  { type: "ping" },
  ...content.flatMap((block, index) => {
    const { text, input, thinking, signature, ...start } = block;
    const deltas = text !== undefined ? text.match(/.{1,3}/gs).map((part) => ({ type: "text_delta", text: part }))
      : input ? JSON.stringify(input).match(/.{1,5}/gs).map((part) => ({ type: "input_json_delta", partial_json: part }))
        : [{ type: "thinking_delta", thinking }, { type: "signature_delta", signature }];
    return [
      { type: "content_block_start", index, content_block: { ...start, ...(text !== undefined ? { text: "" } : input ? { input: {} } : { thinking: "", signature: "" }) } },
      ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
      { type: "content_block_stop", index },
    ];
  }),
  { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 3 } },
  { type: "message_stop" },
];
const sse = (list, size = 7) => {
  const bytes = new TextEncoder().encode(list.map((ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`).join(""));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
};
const open = (body, over = {}) => openMessageThread({ body, headers: headers(), apiKey: "k", ...over });
const user = (text) => ({ role: "user", content: [{ type: "text", text, cache_control: { type: "ephemeral" } }] });
const plainUser = (text) => ({ role: "user", content: [{ type: "text", text }] });
const reply = [
  { type: "thinking", thinking: "hm", signature: "sig" },
  { type: "text", text: "Grüße, ich schaue nach 🙂" },
  { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls \"ä\"", n: 1.5 } },
];
const start = async (id = "msg_a", content = reply, stop) => {
  const thread = open({ model: "m", system: [{ type: "text", text: "s" }], tools: [{ name: "Bash" }], messages: [user("one")], thread: { type: "create" } });
  await thread.follow(sse(events(id, content, stop))).text();
  return thread;
};
const next = (id = "msg_a", over) => open({ model: "m", messages: [user("two")], thread: { type: "continue", previous_message_id: id } }, over);

beforeEach(() => resetMessageThreads());

describe("message threads for clients", () => {
  it("leaves requests without a thread alone", () => {
    expect(open({ messages: [user("x")] })).toBeNull();
    expect(open({ messages: [user("x")], thread: { type: "none" } })).toBeNull();
  });

  it("passes a new thread on as a normal request", async () => {
    const thread = await start();
    expect(thread.body).not.toHaveProperty("thread");
    expect(thread.body.messages).toEqual([user("one")]);
    expect(thread.headers.get("anthropic-beta")).toBe("effort-2025-11-24");
    expect(thread.headers.get("authorization")).toBe("Bearer k");
  });

  it("puts the full conversation together, answer included", async () => {
    await start();
    const { body } = next();
    expect(body.messages).toEqual([plainUser("one"), { role: "assistant", content: reply }, user("two")]);
    expect(body.system).toEqual([{ type: "text", text: "s" }]);
    expect(body.tools).toEqual([{ name: "Bash" }]);
  });

  it("forwards every byte unchanged", async () => {
    const thread = open({ model: "m", messages: [user("one")], thread: { type: "create" } });
    expect(await thread.follow(sse(events("msg_a", reply))).text()).toBe(await sse(events("msg_a", reply)).text());
  });

  it("grows over several turns and may repeat the last one", async () => {
    await start();
    for (const [from, to] of [["msg_a", "msg_b"], ["msg_b", "msg_c"]]) await next(from).follow(sse(events(to, [{ type: "text", text: to }], "end_turn"))).text();
    expect(next("msg_c").body.messages).toHaveLength(7);
    expect(next("msg_b").body.messages).toHaveLength(5);
    expect(next("msg_a").response.status).toBe(404);
    expect(messageThreadStats()).toMatchObject({ threads: 1, turns: 2 });
  });

  it("asks for the full conversation when it is unknown", async () => {
    await start();
    for (const gone of [next("msg_x"), next("msg_a", { apiKey: "other" }), next("msg_a", { now: Date.now() + 61 * 60 * 1000 })]) {
      expect(gone.response.status).toBe(404);
      expect(await gone.response.json()).toMatchObject({ type: "error", error: { type: "not_found_error", details: { error_code: "thread_not_found" } } });
    }
  });

  it("does not notice changes later steps make to the request", async () => {
    await start();
    const first = next();
    first.body.messages[0].content[0].text = "changed";
    first.body.messages[1].content.length = 0;
    expect(next().body.messages[1].content).toEqual(reply);
    expect(next().body.messages[0]).toEqual(plainUser("one"));
  });

  it.each([
    ["cut off", (list) => list.slice(0, -1), "msg_a"],
    ["with an error", (list) => [...list.slice(0, 3), { type: "error", error: {} }, ...list.slice(3)], "msg_a"],
    ["with an unknown part", (list) => list.map((ev) => (ev.delta?.type === "text_delta" ? { ...ev, delta: { type: "new_delta" } } : ev)), "msg_a"],
    ["with a made-up id", (list) => list, "msg_1798581600000"],
  ])("never continues an answer %s", async (_name, change, id) => {
    const thread = open({ model: "m", messages: [user("one")], thread: { type: "create" } });
    await thread.follow(sse(change(events(id, reply)))).text();
    expect(next(id).response.status).toBe(404);
  });

  it.each(["max_tokens", "refusal"])("never continues after %s", async (stop) => {
    await start("msg_a", reply, stop);
    expect(next().response.status).toBe(404);
  });

  it("keeps answers that arrive as JSON", async () => {
    const thread = open({ model: "m", messages: [user("one")], thread: { type: "create" } });
    const message = { id: "msg_j", type: "message", role: "assistant", content: reply, stop_reason: "tool_use" };
    await thread.follow(Response.json(message)).json();
    expect(next("msg_j").body.messages[1].content).toEqual(reply);
  });

  it("recognises an answer only when it comes back complete", () => {
    const [thinking, text, tool] = reply;
    expect(answerKey([{ ...thinking, thinking: "" }, { type: "text", text: "" }, { ...text, cache_control: { type: "ephemeral" } }, { ...tool, caller: { type: "direct" } }])).toBe(answerKey(reply));
    for (const changed of [[text, tool], [thinking, { ...text, text: `${text.text} ` }, tool], [thinking, text, { ...tool, input: {} }], [thinking, text]]) expect(answerKey(changed)).not.toBe(answerKey(reply));
    expect(answerKey("a")).toBe(answerKey([{ type: "text", text: "a" }]));
  });
});
