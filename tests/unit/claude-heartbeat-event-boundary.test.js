// The passthrough stream forwards SSE events line by line. A heartbeat that lands
// between `event:` and `data:` ends the open event early: Claude Code then reports
// "The response stream was malformed" and stops the turn.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHeartbeatInjector, CLAUDE_PING_PAYLOAD } from "../../open-sse/handlers/chatCore/codebuddyHeartbeat.js";

const INTERVAL_MS = 15000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function open(payload = CLAUDE_PING_PAYLOAD) {
  const injector = createHeartbeatInjector(INTERVAL_MS, payload);
  const writer = injector.writable.getWriter();
  const reader = injector.readable.getReader();
  let out = "";
  const done = (async () => {
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) return;
      out += dec.decode(value);
    }
  })();
  return {
    send: (text) => writer.write(enc.encode(text)),
    tick: () => vi.advanceTimersByTimeAsync(INTERVAL_MS),
    end: async () => { await writer.close(); await done; return out; },
    text: () => out,
  };
}

function parseEvents(text) {
  return text.split(/\r?\n\r?\n/).filter((b) => b.trim()).map((block) => {
    const lines = block.split(/\r?\n/);
    const name = lines.filter((l) => l.startsWith("event:")).map((l) => l.slice(6).trim());
    const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    return { name, data };
  });
}

function expectWellFormed(text) {
  for (const { name, data } of parseEvents(text)) {
    expect(name).toHaveLength(1);
    expect(data).toHaveLength(1);
    expect(JSON.parse(data[0]).type).toBe(name[0]);
  }
}

const count = (text, part) => text.split(part).length - 1;
const DELTA = `data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}`;

describe("heartbeat stays between SSE events", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, "log").mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("waits when the tick falls between the event and the data line", async () => {
    const s = open();
    await s.send("event: content_block_delta\n");
    await s.tick();
    expect(count(s.text(), "event: ping")).toBe(1);
    await s.send(`${DELTA}\n`);
    expect(count(s.text(), "event: ping")).toBe(1);
    await s.send("\n");
    const out = await s.end();
    expect(count(out, "event: ping")).toBe(2);
    expect(out.endsWith(`${DELTA}\n\n${CLAUDE_PING_PAYLOAD}`)).toBe(true);
    expectWellFormed(out);
  });

  it("waits when the tick falls between the data line and the blank line", async () => {
    const s = open();
    await s.send(`event: content_block_delta\n${DELTA}\n`);
    await s.tick();
    await s.send("\n");
    const out = await s.end();
    expect(count(out, "event: ping")).toBe(2);
    expectWellFormed(out);
  });

  it("waits in the middle of a line", async () => {
    const s = open();
    await s.send(`event: content_block_delta\n${DELTA.slice(0, 40)}`);
    await s.tick();
    await s.send(`${DELTA.slice(40)}\n\n`);
    const out = await s.end();
    expect(count(out, "event: ping")).toBe(2);
    expectWellFormed(out);
  });

  it("recognises CRLF line ends, also split over chunks", async () => {
    const s = open();
    await s.send("event: content_block_delta\r\n");
    await s.tick();
    await s.send(`${DELTA}\r\n\r`);
    await s.send("\n");
    const out = await s.end();
    expect(count(out, "event: ping")).toBe(2);
    expectWellFormed(out);
  });

  it("sends one heartbeat for several ticks inside the same event", async () => {
    const s = open();
    await s.send("event: content_block_delta\n");
    await s.tick();
    await s.tick();
    await s.tick();
    await s.send(`${DELTA}\n\n`);
    const out = await s.end();
    expect(count(out, "event: ping")).toBe(2);
    expectWellFormed(out);
  });

  it("still sends at once and on every tick while the upstream is silent", async () => {
    const s = open();
    await s.tick();
    await s.send(`event: content_block_delta\n${DELTA}\n\n`);
    await s.tick();
    await s.tick();
    const out = await s.end();
    expect(count(out, "event: ping")).toBe(4);
    expectWellFormed(out);
  });

  it("keeps the comment heartbeat out of an open event too", async () => {
    const s = open(": heartbeat\n\n");
    await s.send("event: content_block_delta\n");
    await s.tick();
    await s.send(`${DELTA}\n\n`);
    const out = await s.end();
    expect(out).toContain(`event: content_block_delta\n${DELTA}\n\n: heartbeat\n\n`);
  });
});
