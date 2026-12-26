import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/usageDb.js", () => ({
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {})
}));

const { FORMATS } = await import("../../open-sse/translator/formats.js");
const { handleForcedSSEToJson } = await import("../../open-sse/handlers/chatCore/sseToJsonHandler.js");
const { translateNonStreamingResponse } = await import("../../open-sse/handlers/chatCore/nonStreamingHandler.js");

function context(raw, sourceFormat, targetFormat) {
  return {
    providerResponse: new Response(raw, { headers: { "content-type": "text/event-stream" } }),
    provider: targetFormat === FORMATS.OPENAI_RESPONSES ? "codex" : "op-test-chat",
    model: "test-model",
    sourceFormat,
    targetFormat,
    body: { model: "test-model", stream: false, messages: [] },
    stream: false,
    requestStartTime: Date.now(),
    connectionId: "test-connection",
    clientRawRequest: { endpoint: "/v1/messages" },
    trackDone: vi.fn(),
    appendLog: vi.fn()
  };
}

function responsesSSE(output, usage = { input_tokens: 12, output_tokens: 7, total_tokens: 19 }) {
  const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  return event("response.created", { response: { id: "resp_test", created_at: 1700000000 } })
    + output.map((item, output_index) => event("response.output_item.done", { item, output_index })).join("")
    + event("response.completed", { response: { usage } });
}

const toolItem = { type: "function_call", call_id: "call_test", name: "lookup", arguments: '{"code":"A"}' };

describe("Claude JSON clients behind forced-stream upstreams", () => {
  it.each([FORMATS.OPENAI, FORMATS.OPENAI_RESPONSES, FORMATS.CLAUDE])("keeps cached input in the total exactly once for %s", async (source) => {
    const { saveRequestUsage, saveRequestDetail } = await import("@/lib/usageDb.js");
    const usage = {
      input_tokens: 190000, output_tokens: 500, total_tokens: 190500,
      input_tokens_details: { cached_tokens: 189000 }, output_tokens_details: { reasoning_tokens: 300 },
    };
    const raw = responsesSSE([toolItem], usage).replaceAll("\n", "\r\n");
    const ctx = context(raw, source, FORMATS.OPENAI_RESPONSES);
    ctx.sessionHandle = { usage: vi.fn(), firstByte: vi.fn() };
    const result = await handleForcedSSEToJson(ctx);
    const json = await result.response.json();
    expect(saveRequestUsage).toHaveBeenLastCalledWith(expect.objectContaining({ tokens: {
      prompt_tokens: 190000, cached_tokens: 189000, cache_creation_input_tokens: 0, completion_tokens: 500, total_tokens: 190500,
    } }));
    expect(ctx.sessionHandle.usage.mock.calls[0][0]).toMatchObject({ prompt_tokens: 190000, cached_tokens: 189000, completion_tokens: 500 });
    expect(ctx.sessionHandle.firstByte).toHaveBeenCalledTimes(1);
    expect(saveRequestDetail.mock.calls.at(-1)[0].tokens).toMatchObject({ prompt_tokens: 190000, completion_tokens: 500 });
    if (source === FORMATS.OPENAI_RESPONSES) expect(json.usage).toEqual(usage);
    if (source === FORMATS.OPENAI) expect(json.usage).toMatchObject({ prompt_tokens: 190000, prompt_tokens_details: { cached_tokens: 189000 }, total_tokens: 190500 });
    if (source === FORMATS.CLAUDE) expect(json.usage).toMatchObject({ input_tokens: 1000, cache_read_input_tokens: 189000, output_tokens: 500 });
  });

  it("preserves nested cache reads on LF streams with response.done", async () => {
    const raw = responsesSSE([], { input_tokens: 12, output_tokens: 7, input_tokens_details: { cached_tokens: 10 } }).replace("response.completed", "response.done");
    const result = await handleForcedSSEToJson(context(raw, FORMATS.OPENAI, FORMATS.OPENAI_RESPONSES));
    expect((await result.response.json()).usage).toMatchObject({ prompt_tokens: 12, prompt_tokens_details: { cached_tokens: 10 }, total_tokens: 19 });
  });

  it.each(["<decision>allow</decision>", "<decision>block</decision>"])("preserves the upstream text verbatim: %s", async (text) => {
    const raw = responsesSSE([{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }]);
    const result = await handleForcedSSEToJson(context(raw, FORMATS.CLAUDE, FORMATS.OPENAI_RESPONSES));
    expect(result.success).toBe(true);
    expect(result.response.headers.get("content-type")).toBe("application/json");
    const json = await result.response.json();
    expect(json).toMatchObject({
      type: "message",
      role: "assistant",
      model: "test-model",
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 12, output_tokens: 7 }
    });
    expect(json).not.toHaveProperty("choices");
    expect(json.content.filter(block => block.type === "text").map(block => block.text).join("")).toBe(text);
  });

  it("returns Responses function calls as Claude tool_use blocks", async () => {
    const result = await handleForcedSSEToJson(context(responsesSSE([toolItem]), FORMATS.CLAUDE, FORMATS.OPENAI_RESPONSES));
    const json = await result.response.json();
    expect(json.content).toEqual([{ type: "tool_use", id: "call_test", name: "lookup", input: { code: "A" } }]);
    expect(json.stop_reason).toBe("tool_use");
  });

  it("returns standard Chat SSE as a Claude message and preserves truncation", async () => {
    const chunks = [
      { id: "chatcmpl_test", model: "test-model", choices: [{ delta: { content: "partial" }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "length" }], usage: { prompt_tokens: 8, completion_tokens: 2 } }
    ];
    const raw = chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
    const result = await handleForcedSSEToJson(context(raw, FORMATS.CLAUDE, FORMATS.OPENAI));
    const json = await result.response.json();
    expect(json.content).toEqual([{ type: "text", text: "partial" }]);
    expect(json.stop_reason).toBe("max_tokens");
    expect(json.usage).toEqual({ input_tokens: 8, output_tokens: 2 });
  });

  it("keeps an empty output as empty text rather than inventing a decision", async () => {
    const result = await handleForcedSSEToJson(context(responsesSSE([]), FORMATS.CLAUDE, FORMATS.OPENAI_RESPONSES));
    expect((await result.response.json()).content).toEqual([{ type: "text", text: "" }]);
  });

  it.each([FORMATS.OPENAI, FORMATS.OPENAI_RESPONSES, FORMATS.GEMINI])("keeps the existing %s client shape", async (sourceFormat) => {
    const raw = responsesSSE([{ type: "message", role: "assistant", content: [{ type: "output_text", text: "hello" }] }]);
    const result = await handleForcedSSEToJson(context(raw, sourceFormat, FORMATS.OPENAI_RESPONSES));
    const json = await result.response.json();
    if (sourceFormat === FORMATS.OPENAI) expect(json.choices[0].message.content).toBe("hello");
    else if (sourceFormat === FORMATS.OPENAI_RESPONSES) expect(json.output[0].content[0].text).toBe("hello");
    else expect(json.response.candidates[0].content.parts[0].text).toBe("hello");
  });

  it("reuses the same conversion for ordinary non-streaming Chat responses", () => {
    const json = translateNonStreamingResponse({
      id: "chatcmpl_test",
      model: "test-model",
      choices: [{ message: { content: "unchanged" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 1 }
    }, FORMATS.OPENAI, FORMATS.CLAUDE);
    expect(json.content).toEqual([{ type: "text", text: "unchanged" }]);
    expect(json.stop_reason).toBe("end_turn");
  });
});
