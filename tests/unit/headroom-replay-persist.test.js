// The Headroom replay store survives a router restart: without it the first
// turn of every conversation after a restart sent different bytes and rewrote
// the whole prompt cache.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compressWithHeadroom,
  resetHeadroomReplay,
  headroomReplayStats,
  saveHeadroomReplay,
  loadHeadroomReplay,
} from "../../open-sse/rtk/headroom.js";
import { HEADROOM_REPLAY_TTL_MS } from "../../open-sse/rtk/constants.js";

const LOG = "log line ".repeat(40);
const OPTS = { enabled: true, url: "http://headroom:8787", model: "claude-fable-5-2", format: "claude", cacheSafe: true };

const turn1 = () => ({
  system: [{ type: "text", text: "You are a coding agent." }],
  messages: [
    { role: "user", content: [{ type: "text", text: "Fix the build." }] },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "bash", input: { cmd: "make" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `FIRST ${LOG}` }] },
  ],
});

const turn2 = () => {
  const body = turn1();
  body.messages.push(
    { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "bash", input: { cmd: "make test" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: `SECOND ${LOG}` }] },
  );
  return body;
};

function proxy() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const sent = JSON.parse(init.body);
    return new Response(JSON.stringify({
      messages: sent.messages.map((m) => ({ ...m, content: typeof m.content === "string" && m.content.length > 100 ? `${m.content.slice(0, 12)}[compressed]` : m.content })),
      tokens_before: 2000,
      tokens_after: 200,
      tokens_saved: 1800,
    }), { status: 200 });
  });
}

let dir;
let file;

beforeEach(() => {
  resetHeadroomReplay();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-replay-"));
  file = path.join(dir, "headroom-replay.json");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("headroom replay store on disk", () => {
  it("replays the same bytes after a restart", async () => {
    proxy();
    const first = turn1();
    await compressWithHeadroom(first, OPTS);
    const compressed = first.messages[2].content[0].content;
    expect(compressed).toContain("[compressed]");

    expect(saveHeadroomReplay(file)).toBe(true);
    resetHeadroomReplay();
    expect(headroomReplayStats().entries).toBe(0);

    expect(loadHeadroomReplay(file)).toBe(1);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));

    const second = turn2();
    const diagnostics = {};
    await compressWithHeadroom(second, { ...OPTS, diagnostics });
    expect(second.messages[2].content[0].content).toBe(compressed);
    expect(diagnostics.replayed).toBe(1);
  });

  it("skips expired and malformed entries", () => {
    const now = Date.now();
    fs.writeFileSync(file, JSON.stringify({
      v: 1,
      entries: [
        ["a:fresh", { text: "kept", at: now }],
        ["a:old", { text: "expired", at: now - HEADROOM_REPLAY_TTL_MS - 1000 }],
        ["a:bad", { text: 42, at: now }],
        "garbage",
      ],
    }));
    expect(loadHeadroomReplay(file)).toBe(1);
    expect(headroomReplayStats()).toEqual({ entries: 1, chars: 4 });
  });

  it("ignores a missing, broken or foreign-version file", () => {
    expect(loadHeadroomReplay(path.join(dir, "missing.json"))).toBe(0);
    fs.writeFileSync(file, "{not json");
    expect(loadHeadroomReplay(file)).toBe(0);
    fs.writeFileSync(file, JSON.stringify({ v: 99, entries: [["k", { text: "x", at: Date.now() }]] }));
    expect(loadHeadroomReplay(file)).toBe(0);
    expect(headroomReplayStats().entries).toBe(0);
  });

  it("keeps entries already in memory over saved ones", async () => {
    proxy();
    const body = turn1();
    await compressWithHeadroom(body, OPTS);
    saveHeadroomReplay(file);
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    saved.entries[0][1].text = "stale";
    fs.writeFileSync(file, JSON.stringify(saved));
    expect(loadHeadroomReplay(file)).toBe(0);
    expect(headroomReplayStats().entries).toBe(1);
  });

  it("writes atomically and leaves no temp file", async () => {
    proxy();
    await compressWithHeadroom(turn1(), OPTS);
    expect(saveHeadroomReplay(file)).toBe(true);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).entries).toHaveLength(1);
  });
});
