import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BaseExecutor } from "../../open-sse/executors/base.js";
import { CodexExecutor } from "../../open-sse/executors/codex.js";

const encoder = new TextEncoder();

function sseResponse(text) {
  return new Response(encoder.encode(text), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

const silentLog = { debug() {}, warn() {}, info() {} };

describe("CodexExecutor SSE overloaded → 503 fallback", () => {
  let executeSpy;

  beforeEach(() => {
    executeSpy = vi.spyOn(BaseExecutor.prototype, "execute");
  });

  afterEach(() => {
    executeSpy.mockRestore();
  });

  it("retries an overloaded SSE then returns the healthy stream", async () => {
    executeSpy
      .mockResolvedValueOnce({
        response: sseResponse("event: error\ndata: {\"type\":\"server_is_overloaded\"}\n\n"),
      })
      .mockResolvedValueOnce({
        response: sseResponse("event: response.output_text.delta\ndata: {\"delta\":\"ok\"}\n\n"),
      });

    const executor = new CodexExecutor();
    executor.config = { ...executor.config, retry: { 503: { attempts: 1, delayMs: 0 } } };

    const result = await executor.execute({
      model: "gpt-5.6-sol",
      body: { model: "gpt-5.6-sol", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }] },
      stream: true,
      credentials: { accessToken: "t", connectionId: "c" },
      log: silentLog,
    });

    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(result.response.status).toBe(200);
    const text = await result.response.text();
    expect(text).toContain("output_text.delta");
  });

  it("returns HTTP 503 after SSE overloaded retries are exhausted so combo can fall through", async () => {
    executeSpy.mockResolvedValue({
      response: sseResponse("event: error\ndata: {\"type\":\"server_is_overloaded\",\"message\":\"upstream busy\"}\n\n"),
    });

    const executor = new CodexExecutor();
    executor.config = { ...executor.config, retry: { 503: { attempts: 0, delayMs: 0 } } };

    const result = await executor.execute({
      model: "gpt-5.6-sol",
      body: { model: "gpt-5.6-sol", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }] },
      stream: true,
      credentials: { accessToken: "t", connectionId: "c" },
      log: silentLog,
    });

    expect(result.response.status).toBe(503);
    const json = await result.response.json();
    expect(json.error.code).toBe("server_is_overloaded");
    expect(json.error.message).toMatch(/overloaded/i);
  });
});
