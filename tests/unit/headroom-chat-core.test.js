import { describe, it, expect, vi, beforeEach } from "vitest";
import "../translator/registerAll.js";

const { executeMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
}));

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: () => ({
    noAuth: true,
    execute: executeMock,
  }),
}));

vi.mock("../../open-sse/utils/requestLogger.js", () => ({
  createRequestLogger: async () => ({
    logClientRawRequest: vi.fn(),
    logRawRequest: vi.fn(),
    logTargetRequest: vi.fn(),
    logProviderResponse: vi.fn(),
    logConvertedResponse: vi.fn(),
    logError: vi.fn(),
  }),
}));

vi.mock("../../open-sse/utils/stream.js", () => ({
  COLORS: { red: "", reset: "" },
  createPassthroughStreamWithLogger: vi.fn(() => new TransformStream()),
  createSSETransformStreamWithLogger: vi.fn(() => new TransformStream()),
}));

vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");

describe("handleChatCore Headroom diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn(async (url) => {
      if (String(url).includes("/v1/compress")) {
        throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8787"), { code: "ECONNREFUSED" });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    executeMock.mockResolvedValue({
      response: new Response(JSON.stringify({
        id: "chatcmpl-test",
        object: "chat.completion",
        choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop", index: 0 }],
      }), { status: 200, headers: { "content-type": "application/json" } }),
      url: "https://api.openai.com/v1/chat/completions",
      headers: {},
      transformedBody: null,
    });
  });

  it("logs why Headroom was skipped on chat completions", async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };

    await handleChatCore({
      body: { model: "gpt-4o", stream: false, messages: [{ role: "user", content: "hello" }] },
      modelInfo: { provider: "openai", model: "gpt-4o" },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "http://localhost:8787",
      headroomCompressUserMessages: false,
      rtkEnabled: false,
      cavemanEnabled: false,
      ponytailEnabled: false,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: { accept: "application/json" },
      },
    });

    expect(log.warn).toHaveBeenCalledWith(
      "HEADROOM",
      expect.stringContaining("skipped: request failed")
    );
    expect(log.warn).toHaveBeenCalledWith(
      "HEADROOM",
      expect.stringContaining("ECONNREFUSED")
    );
    expect(log.warn).toHaveBeenCalledWith(
      "HEADROOM",
      expect.stringContaining("http://localhost:8787/v1/compress")
    );
  });

  it("scrubs credentials and query strings from Headroom fetch errors", async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };

    global.fetch = vi.fn(async () => {
      throw new Error("failed to fetch https://user:secret@example.com:8787/proxy/v1/compress?token=abc123");
    });

    await handleChatCore({
      body: { model: "gpt-4o", stream: false, messages: [{ role: "user", content: "hello" }] },
      modelInfo: { provider: "openai", model: "gpt-4o" },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "https://user:secret@example.com:8787/proxy?token=abc123",
      headroomCompressUserMessages: false,
      rtkEnabled: false,
      cavemanEnabled: false,
      ponytailEnabled: false,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: { accept: "application/json" },
      },
    });

    const logs = JSON.stringify(log.warn.mock.calls);
    expect(logs).toContain("https://example.com:8787/proxy/v1/compress");
    expect(logs).not.toContain("user");
    expect(logs).not.toContain("secret");
    expect(logs).not.toContain("abc123");
  });

  it("masks credentials and query strings in Headroom endpoint diagnostics", async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };

    await handleChatCore({
      body: { model: "gpt-4o", stream: false, messages: [{ role: "user", content: "hello" }] },
      modelInfo: { provider: "openai", model: "gpt-4o" },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "https://user:secret@example.com:8787/proxy?token=abc123",
      headroomCompressUserMessages: false,
      rtkEnabled: false,
      cavemanEnabled: false,
      ponytailEnabled: false,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: { accept: "application/json" },
      },
    });

    const logs = JSON.stringify(log.warn.mock.calls);
    expect(global.fetch).toHaveBeenCalledWith(
      "https://user:secret@example.com:8787/proxy/v1/compress?token=abc123",
      expect.any(Object)
    );
    expect(logs).toContain("https://example.com:8787/proxy/v1/compress");
    expect(logs).not.toContain("user");
    expect(logs).not.toContain("secret");
    expect(logs).not.toContain("abc123");
  });

  it.each([["openai", "gpt-4o"], ["commandcode", "test-model"]])("sends Headroom-compressed messages to the %s executor", async (provider, model) => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const original = "very large context that should be replaced";
    const compressed = "compressed context";

    global.fetch = vi.fn(async (url) => {
      if (String(url).includes("/v1/compress")) {
        return new Response(JSON.stringify({
          messages: [{ role: "user", content: compressed }],
          tokens_before: 100,
          tokens_after: 10,
          tokens_saved: 90,
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    await handleChatCore({
      body: { model, stream: false, messages: [{ role: "user", content: original }] },
      modelInfo: { provider, model },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "http://localhost:8787",
      headroomCompressUserMessages: false,
      rtkEnabled: false,
      cavemanEnabled: false,
      ponytailEnabled: false,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: { accept: "application/json" },
      },
    });

    expect(executeMock).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.objectContaining(provider === "commandcode"
        ? { params: expect.objectContaining({ messages: [{ role: "user", content: [{ type: "text", text: compressed }] }] }) }
        : { messages: [{ role: "user", content: compressed }] }),
    }));
    expect(JSON.stringify(executeMock.mock.calls[0][0].body)).not.toContain(original);
    expect(log.info).toHaveBeenCalledWith("HEADROOM", expect.stringContaining("reported token delta=90 before=100 after=10"));
    expect(log.info).toHaveBeenCalledWith("HEADROOM", expect.stringContaining("body="));
    expect(log.info).toHaveBeenCalledWith("HEADROOM", expect.stringContaining("messages="));

    const logs = JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls]);
    expect(logs).not.toContain("saved");
    expect(logs).not.toContain(original);
  });

  it("sends compressed Responses tool output through the Antigravity translator to its executor", async () => {
    const original = "search output ".repeat(1000);
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
    global.fetch = vi.fn(async (_url, init) => {
      const payload = JSON.parse(init.body);
      return new Response(JSON.stringify({
        messages: payload.messages.map((message) => ({ ...message, content: "short result" })),
        tokens_before: 1000, tokens_after: 10, tokens_saved: 990,
      }));
    });

    await handleChatCore({
      body: {
        model: "gemini-2.5-flash", stream: true,
        input: [
          { type: "function_call", call_id: "call_1", name: "search", arguments: '{"query":"symbol"}' },
          { type: "function_call_output", call_id: "call_1", output: original },
          { role: "user", content: "continue" },
        ],
        tools: [{ type: "function", name: "search", parameters: { type: "object" } }],
      },
      modelInfo: { provider: "antigravity", model: "gemini-2.5-flash" },
      credentials: { accessToken: "test-token", projectId: "test-project" },
      sourceFormatOverride: "openai-responses",
      log, connectionId: "test-conn", headroomEnabled: true, headroomUrl: "http://localhost:8787",
      rtkEnabled: false, cavemanEnabled: false, ponytailEnabled: false,
      clientRawRequest: { endpoint: "/v1/responses", body: {}, headers: {} },
    });

    expect(global.fetch).toHaveBeenCalledOnce();
    expect(executeMock).toHaveBeenCalledOnce();
    const outbound = executeMock.mock.calls[0][0].body;
    const parts = outbound.request.contents.flatMap((content) => content.parts);
    expect(parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ functionResponse: expect.objectContaining({ id: "call_1", response: { result: { result: "short result" } } }) }),
      expect.objectContaining({ functionCall: expect.objectContaining({ name: "search", args: { query: "symbol" } }) }),
    ]));
    expect(JSON.stringify(outbound)).not.toContain(original);
    expect(log.info).toHaveBeenCalledWith("HEADROOM", expect.stringContaining("reported token delta=990"));
  });

  it("keeps the Claude history byte-identical across turns by default (cache-safe)", async () => {
    const { resetHeadroomReplay } = await import("../../open-sse/rtk/headroom.js");
    resetHeadroomReplay();
    const model = "claude-opus-5-5";
    const log = "line\n".repeat(400);
    const t1 = [
      { role: "user", content: [{ type: "text", text: "run the tests" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { cmd: "npm test" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `FIRST ${log}` }] },
    ];
    const t2 = [
      ...structuredClone(t1),
      { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Bash", input: { cmd: "npm run lint" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: `SECOND ${log}` }] },
    ];
    global.fetch = vi.fn(async (_url, init) => {
      const payload = JSON.parse(init.body);
      return Response.json({
        messages: payload.messages.map((m) => ({ ...m, content: typeof m.content === "string" && m.content.length > 100 ? `${m.content.slice(0, 6)}[c]` : m.content })),
        tokens_before: 1000, tokens_after: 10, tokens_saved: 990,
      });
    });
    const run = (messages) => handleChatCore({
      body: { model, stream: false, max_tokens: 1024, messages, tools: [{ name: "Bash", input_schema: { type: "object" } }] },
      modelInfo: { provider: "anthropic", model }, sourceFormatOverride: "claude",
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() }, connectionId: "test-conn",
      headroomEnabled: true, headroomUrl: "http://localhost:8787",
      rtkEnabled: false, cavemanEnabled: false, ponytailEnabled: false,
      clientRawRequest: { endpoint: "/v1/messages", body: {}, headers: {} },
    });

    await run(structuredClone(t1));
    const firstOut = executeMock.mock.calls.at(-1)[0].body.messages;
    await run(structuredClone(t2));
    const secondOut = executeMock.mock.calls.at(-1)[0].body.messages;

    const strip = (v) => JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x));
    expect(firstOut[2].content[0].content).toBe("FIRST [c]");
    expect(strip(secondOut.slice(0, 3))).toBe(strip(firstOut.slice(0, 3)));
    expect(secondOut[4].content[0].content).toBe("SECOND[c]");
  });

  it("sends a non-streaming Claude request upstream as a stream and returns the exact message JSON", async () => {
    const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    const sse = [
      ev("message_start", { message: { id: "msg_x", type: "message", role: "assistant", model: "claude-fable-5-2", content: [], stop_reason: null, usage: { input_tokens: 3, cache_read_input_tokens: 500000, output_tokens: 1 } } }),
      ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
      ev("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "sig-1" } }),
      ev("content_block_stop", { index: 0 }),
      ev("content_block_start", { index: 1, content_block: { type: "text", text: "" } }),
      ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "done" } }),
      ev("content_block_stop", { index: 1 }),
      ev("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 42 } }),
      ev("message_stop", {}),
    ].join("");
    executeMock.mockResolvedValueOnce({
      response: new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }),
      url: "https://api.anthropic.com/v1/messages",
      headers: {},
      transformedBody: null,
    });

    const result = await handleChatCore({
      body: { model: "claude-fable-5-2", stream: false, max_tokens: 64000, messages: [{ role: "user", content: "hi" }] },
      modelInfo: { provider: "claude", model: "claude-fable-5-2" }, sourceFormat: "claude", sourceFormatOverride: "claude",
      credentials: { apiKey: "sk-ant-api03-test", providerSpecificData: {} },
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() }, connectionId: "c1",
      headroomEnabled: false, rtkEnabled: false, cavemanEnabled: false, ponytailEnabled: false,
      clientRawRequest: { endpoint: "/v1/messages", body: {}, headers: {} },
    });

    const call = executeMock.mock.calls.at(-1)[0];
    expect(call.stream).toBe(true);
    expect(call.body.stream).toBe(true);
    expect(result.success).toBe(true);
    const json = await result.response.json();
    expect(json.content).toEqual([
      { type: "thinking", thinking: "", signature: "sig-1" },
      { type: "text", text: "done" },
    ]);
    expect(json.stop_reason).toBe("end_turn");
    expect(json.usage.output_tokens).toBe(42);
    expect(json.usage.cache_read_input_tokens).toBe(500000);
  });

  it.each(["anthropic", "claude"])("preserves Claude PDFs and tool results through Headroom to the %s executor", async (provider) => {
    const model = "claude-sonnet-4-5";
    const document = { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0xLjQK" }, title: "report.pdf" };
    const toolUse = { type: "tool_use", id: "toolu_pdf", name: "read_pdf", input: { path: "report.pdf" } };
    const messages = [
      { role: "user", content: [{ type: "text", text: "Summarize the attached PDF document" }, document] },
      { role: "assistant", content: [toolUse] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_pdf", content: [
        { type: "text", text: "Long extracted PDF contents" }, document,
      ] }] },
    ];
    const expected = structuredClone(messages);
    expected[0].content[0].text = "short";
    expected[2].content[0].content[0].text = "short";
    expected[1].content[0].cache_control = provider === "claude" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
    expected[2].content[0].cache_control = expected[1].content[0].cache_control;
    global.fetch = vi.fn(async (_url, init) => {
      const payload = JSON.parse(init.body);
      return Response.json({
        messages: payload.messages.map((message) => ({ ...message, content: message.content ? "short" : "" })),
        tokens_before: 100, tokens_after: 10, tokens_saved: 90,
      });
    });

    await handleChatCore({
      body: { model, stream: false, max_tokens: 2048, messages, tools: [{ name: "read_pdf", input_schema: { type: "object" } }] },
      modelInfo: { provider, model }, sourceFormatOverride: "claude",
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() }, connectionId: "test-conn",
      headroomEnabled: true, headroomUrl: "http://localhost:8787", headroomCompressUserMessages: true, headroomCacheSafe: false,
      rtkEnabled: false, cavemanEnabled: false, ponytailEnabled: false,
      clientRawRequest: { endpoint: "/v1/messages", body: {}, headers: {} },
    });

    expect(global.fetch).toHaveBeenCalledOnce();
    expect(executeMock).toHaveBeenCalledOnce();
    expect(executeMock.mock.calls[0][0].body.messages).toEqual(expected);
  });

  it("does not warn about healthy message compression when tools dominate the body", async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const original = "x".repeat(1000);
    const compressed = "x".repeat(500);
    const tools = [{
      type: "function",
      function: { name: "lookup", description: "tool description".repeat(10000) },
    }];
    global.fetch = vi.fn(async () => new Response(JSON.stringify({
      messages: [{ role: "user", content: compressed }],
      tokens_before: 1000,
      tokens_after: 500,
      tokens_saved: 500,
    }), { status: 200 }));

    await handleChatCore({
      body: { model: "gpt-4o", stream: false, messages: [{ role: "user", content: original }], tools },
      modelInfo: { provider: "openai", model: "gpt-4o" },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "http://localhost:8787",
      rtkEnabled: false,
      cavemanEnabled: false,
      ponytailEnabled: false,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: { accept: "application/json" },
      },
    });

    expect(executeMock).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.objectContaining({
        messages: [{ role: "user", content: compressed }],
        tools,
      }),
    }));
    expect(log.warn.mock.calls.filter(([tag]) => tag === "HEADROOM")).toEqual([]);
    expect(log.info).toHaveBeenCalledWith("HEADROOM", expect.stringContaining("effective=0.3%"));
    expect(JSON.stringify(log.info.mock.calls)).not.toContain(tools[0].function.description);
  });

  it("warns when Headroom reports savings but messages barely shrink", async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const original = "x".repeat(1000);
    const nearlySame = "x".repeat(990);

    global.fetch = vi.fn(async (url) => {
      if (String(url).includes("/v1/compress")) {
        return new Response(JSON.stringify({
          messages: [{ role: "user", content: nearlySame }],
          tokens_before: 1000,
          tokens_after: 100,
          tokens_saved: 900,
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    await handleChatCore({
      body: { model: "gpt-4o", stream: false, messages: [{ role: "user", content: original }] },
      modelInfo: { provider: "openai", model: "gpt-4o" },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "http://localhost:8787",
      headroomCompressUserMessages: false,
      rtkEnabled: false,
      cavemanEnabled: false,
      ponytailEnabled: false,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: { accept: "application/json" },
      },
    });

    expect(log.warn).toHaveBeenCalledWith(
      "HEADROOM",
      expect.stringContaining("reported token delta, but messages and outbound JSON shrank <5%")
    );
  });

  it("bypasses token savers when requested by the client", async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const pxpipeTransform = vi.fn();
    const messages = [{ role: "user", content: "Write polished prose." }];

    global.fetch = vi.fn(async (url) => {
      throw new Error(`unexpected fetch: ${url}`);
    });

    await handleChatCore({
      body: { model: "gpt-4o", stream: false, messages },
      modelInfo: { provider: "openai", model: "gpt-4o" },
      credentials: { apiKey: "test-key", providerSpecificData: {} },
      log,
      connectionId: "test-conn",
      headroomEnabled: true,
      headroomUrl: "http://localhost:8787",
      headroomCompressUserMessages: true,
      rtkEnabled: true,
      cavemanEnabled: true,
      cavemanLevel: "full",
      ponytailEnabled: true,
      ponytailLevel: "full",
      pxpipeEnabled: true,
      pxpipeTransform,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: {},
        headers: {
          accept: "application/json",
          "x-9router-token-saver": "off",
        },
      },
    });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(pxpipeTransform).not.toHaveBeenCalled();
    expect(executeMock).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.objectContaining({
        messages: [{ role: "user", content: "Write polished prose." }],
      }),
    }));
  });
});
