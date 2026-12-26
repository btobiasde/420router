// Claude upstream streams get a heartbeat. The Claude `event: ping` frame is only
// valid for Claude-format clients: OpenAI-format SDKs ignore the event name and
// parse {"type":"ping"} as a chat chunk without `choices` (the AI SDK aborts the
// stream with AI_TypeValidationError, so the client sees an empty response).
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/usageDb.js", () => ({
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
  appendRequestLog: vi.fn(async () => {}),
  trackPendingRequest: vi.fn(),
}));

const enc = new TextEncoder();

function claudeUpstream() {
  const frames = [
    `event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","model":"claude-test","usage":{"input_tokens":1,"output_tokens":0}}}\n\n`,
    `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n`,
    `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}\n\n`,
    `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
    `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n`,
    `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
  ];
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i >= frames.length) { controller.close(); return; }
      controller.enqueue(enc.encode(frames[i++]));
    },
  });
}

describe("Claude heartbeat payload per client format", async () => {
  const { createStreamController } = await import("../../open-sse/utils/streamHandler.js");
  const { handleStreamingResponse, buildOnStreamComplete } = await import("../../open-sse/handlers/chatCore/streamingHandler.js");
  const { initTranslators } = await import("../../open-sse/translator/index.js");
  const { FORMATS } = await import("../../open-sse/translator/formats.js");
  await initTranslators();

  const LOG = { line: vi.fn(), errorLine: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  async function streamFor(sourceFormat) {
    const model = "claude-test";
    const body = { model, stream: true, messages: [{ role: "user", content: "hi" }] };
    const { onStreamComplete, streamDetailId } = buildOnStreamComplete({
      provider: "claude", model, connectionId: "conn", apiKey: "sk-x", requestStartTime: Date.now(), body, stream: true,
      clientRawRequest: { endpoint: "/v1/chat/completions" }, reqTag: "t", log: LOG,
    });
    const res = await handleStreamingResponse({
      providerResponse: new Response(claudeUpstream(), { status: 200, headers: { "Content-Type": "text/event-stream" } }),
      provider: "claude", model, sourceFormat, targetFormat: FORMATS.CLAUDE, body, stream: true, requestStartTime: Date.now(),
      connectionId: "conn", apiKey: "sk-x", streamController: createStreamController({ log: LOG, provider: "claude", model }),
      onStreamComplete, streamDetailId, reqTag: "t", log: LOG,
    });
    return res.response.text();
  }

  it("keeps a silent Codex stream alive for a Messages client without inventing content", async () => {
    vi.useFakeTimers();
    let upstream;
    let reader;
    try {
      const model = "test-model";
      const source = new ReadableStream({ start(c) { upstream = c; } });
      const { response } = await handleStreamingResponse({
        providerResponse: new Response(source, { headers: { "content-type": "text/event-stream" } }),
        provider: "codex", model, sourceFormat: FORMATS.CLAUDE, targetFormat: FORMATS.OPENAI_RESPONSES,
        body: { model, stream: true, messages: [] }, stream: true, requestStartTime: Date.now(),
        connectionId: "conn", streamController: createStreamController({ log: LOG, provider: "codex", model }),
        onStreamComplete: vi.fn(), streamDetailId: "detail", reqTag: "t", log: LOG,
      });
      reader = response.body.getReader();
      const received = [];
      const read = () => reader.read().then(({ value }) => received.push(new TextDecoder().decode(value)));
      const first = read();
      await vi.advanceTimersByTimeAsync(0);
      expect(received).toEqual(['event: ping\ndata: {"type":"ping"}\n\n']);
      await first;
      const second = read();
      await vi.advanceTimersByTimeAsync(30000);
      expect(received).toHaveLength(2);
      expect(received[1]).toBe(received[0]);
      await second;
    } finally {
      await reader?.cancel().catch(() => {});
      try { upstream?.close(); } catch {}
      vi.useRealTimers();
    }
  });

  it("OpenAI-format client never receives a data line without choices", async () => {
    const out = await streamFor(FORMATS.OPENAI);
    expect(out).not.toContain(`"type":"ping"`);
    const dataLines = out.split("\n").filter((l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]");
    expect(dataLines.length).toBeGreaterThan(0);
    for (const l of dataLines) expect(Array.isArray(JSON.parse(l.slice(5)).choices)).toBe(true);
    expect(out).toContain(`"content":"hi"`);
  });

  it("Claude-format client still gets the Claude ping event", async () => {
    const out = await streamFor(FORMATS.CLAUDE);
    expect(out.startsWith(`event: ping\ndata: {"type":"ping"}\n\n`)).toBe(true);
    expect(out).toContain(`"text":"hi"`);
  });
});
