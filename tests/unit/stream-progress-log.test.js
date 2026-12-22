// A stream logs its progress every 30 seconds, not once per chunk.
import { describe, it, expect, vi, afterEach } from "vitest";
import { createStreamController, pipeWithDisconnect } from "../../open-sse/utils/streamHandler.js";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("stream progress log", () => {
  it("stays quiet for a short stream and reports a long one per interval", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const progress = () => log.mock.calls.filter(([line]) => String(line).includes("Progress:")).length;
    const run = async (chunks, stepMs) => {
      let i = 0;
      const body = new ReadableStream({
        pull(c) {
          if (i++ >= chunks) return c.close();
          vi.setSystemTime(Date.now() + stepMs);
          c.enqueue(new Uint8Array([1]));
        },
      }, { highWaterMark: 0 });
      const out = pipeWithDisconnect(new Response(body), new TransformStream(), createStreamController({ provider: "p", model: "m" }));
      await new Response(out).arrayBuffer();
    };
    await run(200, 2);
    expect(progress()).toBe(0);
    await run(100, 1000);
    expect(progress()).toBe(3);
  });
});
