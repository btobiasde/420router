// In-flight slot accounting: a request holds exactly one slot until it ends,
// and every end path releases it exactly once.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createStreamController } from "../../open-sse/utils/streamHandler.js";
import { trackPendingRequest, getInFlightCount } from "../../src/lib/db/repos/usageRepo.js";

describe("createStreamController onSettled", () => {
  it("fires once on complete", () => {
    const onSettled = vi.fn();
    const c = createStreamController({ onSettled });
    c.handleComplete();
    c.handleComplete();
    c.handleDisconnect("late");
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith("complete");
  });

  it("fires once on disconnect", () => {
    const onSettled = vi.fn();
    const onDisconnect = vi.fn();
    const c = createStreamController({ onSettled, onDisconnect });
    c.handleDisconnect("client_aborted");
    c.handleError(new Error("after"));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith("disconnect");
  });

  it("fires once on error, also for AbortError", () => {
    const a = vi.fn();
    createStreamController({ onSettled: a, log: { errorLine: () => {}, line: () => {} } }).handleError(new Error("boom"));
    expect(a).toHaveBeenCalledWith("error");
    const b = vi.fn();
    const err = new Error("aborted");
    err.name = "AbortError";
    createStreamController({ onSettled: b, log: { errorLine: () => {}, line: () => {} } }).handleError(err);
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe("trackPendingRequest", () => {
  const conn = "slot-test-conn";
  beforeEach(() => {
    vi.useFakeTimers();
    delete global._pendingRequests.byAccount[conn];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a long-running request counted (no 60 s reset)", () => {
    trackPendingRequest("m", "p", conn, true, false, "opencode");
    trackPendingRequest("m", "p", conn, true, false, "opencode");
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(getInFlightCount(conn)).toBe(2);
    trackPendingRequest("m", "p", conn, false, false, "opencode");
    expect(getInFlightCount(conn)).toBe(1);
    trackPendingRequest("m", "p", conn, false, false, "opencode");
    expect(getInFlightCount(conn)).toBe(0);
  });

  it("decrements the per-client counter on release", () => {
    const before = global._pendingRequests.byClient?.slottest || 0;
    trackPendingRequest("m", "p", conn, true, false, "slottest");
    expect(global._pendingRequests.byClient.slottest).toBe(before + 1);
    trackPendingRequest("m", "p", conn, false, false, "slottest");
    expect(global._pendingRequests.byClient?.slottest || 0).toBe(before);
  });
});

describe("peekStreamForContent reasoning deadline", () => {
  const enc = new TextEncoder();
  const frame = (delta) => `data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;
  function slowStream(frames, gapMs) {
    let i = 0;
    return new ReadableStream({
      async pull(controller) {
        if (i >= frames.length) { controller.close(); return; }
        if (i > 0) await new Promise((r) => setTimeout(r, gapMs));
        controller.enqueue(enc.encode(frames[i++]));
      },
    });
  }

  it("commits early once the stream is reasoning", async () => {
    const { peekStreamForContent } = await import("../../open-sse/services/emptyFailover.js");
    const frames = [frame({ role: "assistant" }), ...Array.from({ length: 50 }, () => frame({ reasoning_content: "hmm" }))];
    const t0 = Date.now();
    const p = await peekStreamForContent(slowStream(frames, 20), { deadlineMs: 5000, reasoningDeadlineMs: 150 });
    expect(p.outcome).toBe("content");
    expect(p.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
    p.reader.cancel();
  });

  it("reasoning-only stream that ends before the deadline is still empty", async () => {
    const { peekStreamForContent } = await import("../../open-sse/services/emptyFailover.js");
    const frames = [frame({ role: "assistant" }), frame({ reasoning_content: "hmm" }), "data: [DONE]\n\n"];
    const p = await peekStreamForContent(slowStream(frames, 5), { deadlineMs: 5000, reasoningDeadlineMs: 1000 });
    expect(p.outcome).toBe("empty");
  });

  it("no reasoning keeps the full deadline", async () => {
    const { peekStreamForContent } = await import("../../open-sse/services/emptyFailover.js");
    const frames = [frame({ role: "assistant" }), frame({}), frame({}), frame({ content: "hi" })];
    const p = await peekStreamForContent(slowStream(frames, 100), { deadlineMs: 5000, reasoningDeadlineMs: 50 });
    expect(p.outcome).toBe("content");
    expect(p.timedOut).toBe(false);
  });
});
