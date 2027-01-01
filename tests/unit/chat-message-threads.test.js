// A client that sends only its new messages: the handlers behind chat.js must see the
// full conversation, on the recovery path (streaming agents) as well as on the plain one.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ core: vi.fn(), key: "sk-one" }));
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false }), getModelAliases: async () => ({}), getComboByName: async () => null, getProviderNodes: async () => [],
  getCombos: async () => [], getProviderConnections: async () => [], getProviderConnectionById: async () => null, getCustomModels: async () => [],
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: vi.fn() }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: async () => ({ connectionId: "c1", connectionName: "one", authType: "oauth", accessToken: "t" }),
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })), clearAccountError: vi.fn(),
  extractApiKey: () => mocks.key, isValidApiKey: async () => true, accessLimitResponse: async () => null,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: async (_p, c) => c, updateProviderCredentials: vi.fn() }));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.core }));

const { handleChat } = await import("../../src/sse/handlers/chat.js");
const { resetMessageThreads } = await import("../../open-sse/services/messageThreads.js");

const TOOL = { name: "Bash", input_schema: { type: "object" } };
const send = (body) => handleChat(new Request("http://localhost/v1/messages", {
  method: "POST",
  headers: { "content-type": "application/json", "user-agent": "claude-cli/2.1.354 (external, cli)", "anthropic-beta": "effort-2025-11-24,message-threads-2026-08-12" },
  body: JSON.stringify({ model: "cc/claude-opus-5-6", max_tokens: 100, tools: [TOOL], ...body }),
}));
let n;
const seen = () => mocks.core.mock.calls.map(([call]) => call);
const reply = (id) => [{ type: "text", text: `answer ${id}` }, { type: "tool_use", id: `toolu_${id}`, name: "Bash", input: { command: "ls" } }];
const sse = (id) => new Response([
  { type: "message_start", message: { id: `msg_${id}`, type: "message", role: "assistant", content: [], usage: {} } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `answer ${id}` } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: `toolu_${id}`, name: "Bash", input: {} } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"command\":\"ls\"}" } },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 3 } },
  { type: "message_stop" },
].map((ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const user = (text) => ({ role: "user", content: [{ type: "text", text }] });

beforeEach(() => {
  n = 0; mocks.key = "sk-one"; mocks.core.mockReset(); resetMessageThreads();
  mocks.core.mockImplementation(async () => ({ success: true, response: sse(++n) }));
});

describe.each([true, false])("threads through handleChat (stream %s)", (stream) => {
  const answer = async (response) => (stream ? response.text() : response.json());
  beforeEach(() => {
    if (!stream) mocks.core.mockImplementation(async () => ({ success: true, response: Response.json({ id: `msg_${++n}`, type: "message", role: "assistant", content: reply(n), stop_reason: "tool_use" }) }));
  });

  it("hands the full conversation on", async () => {
    await answer(await send({ stream, system: "sys", messages: [user("one")], thread: { type: "create" } }));
    await answer(await send({ stream, messages: [user("two")], thread: { type: "continue", previous_message_id: "msg_1" } }));
    const [first, second] = seen();
    expect(first.body).not.toHaveProperty("thread");
    expect(second.body).toMatchObject({ system: "sys", tools: [TOOL], messages: [user("one"), { role: "assistant", content: reply(1) }, user("two")] });
    expect(second.clientRawRequest.headers["anthropic-beta"]).toBe("effort-2025-11-24");
    expect(second.clientRawRequest.body.messages).toHaveLength(3);
  });

  it("asks for everything without calling a provider when the conversation is unknown", async () => {
    await answer(await send({ stream, messages: [user("one")], thread: { type: "create" } }));
    mocks.key = "sk-two";
    const response = await send({ stream, messages: [user("two")], thread: { type: "continue", previous_message_id: "msg_1" } });
    expect(response.status).toBe(404);
    expect((await response.json()).error.details.error_code).toBe("thread_not_found");
    expect(seen()).toHaveLength(1);
  });
});

it("repeats an interrupted turn with the same full conversation", async () => {
  await (await send({ stream: true, messages: [user("one")], thread: { type: "create" } })).text();
  let failed = false;
  mocks.core.mockImplementation(async ({ body }) => {
    if (failed) return { success: true, response: sse(++n) };
    failed = true;
    body.messages.length = 0; // a failed attempt may leave its copy in any state
    return { success: true, response: new Response("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"x\"}}\n\n", { headers: { "content-type": "text/event-stream" } }) };
  });
  await (await send({ stream: true, messages: [user("two")], thread: { type: "continue", previous_message_id: "msg_1" } })).text();
  expect(seen()).toHaveLength(3);
  expect(seen()[2].body.messages).toEqual([user("one"), { role: "assistant", content: reply(1) }, user("two")]);
});
