import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportMemory, importMemoryLine } from "../../open-sse/services/handover.js";
import { REMOVED_NOTE, resetRemovedMedia, restoreRemovedMedia } from "../../open-sse/services/removedMedia.js";
import { resetClearedOutputs, restoreClearedOutputs } from "../../open-sse/services/clearedOutputs.js";
import { followThread, planThread, resetUpstreamThreads } from "../../open-sse/services/upstreamThreads.js";
import { GET } from "../../src/app/api/drain/state/route.js";
import { pullMemory } from "../../src/lib/handover/pull.js";

const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBOR".repeat(200) } };
const shot = (block) => ({ messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "Grüße" }, block] }] }] });
const output = (content) => ({ messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content }] }] });
const big = { role: "user", content: "x".repeat(600_000) };
const plan = (messages) => planThread({ body: { model: "claude-opus-5-6", messages }, headers: { "Anthropic-Beta": "a" }, connectionId: "c1" });
const answered = () => Response.json({ id: "msg_1", type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] });
const reset = () => { resetRemovedMedia(); resetClearedOutputs(); resetUpstreamThreads(); };
const fill = async () => {
  restoreRemovedMedia(shot(image), "key");
  restoreClearedOutputs(output("long output ä"), "key");
  await followThread(plan([big]), answered()).json();
};
const expectKnown = () => {
  const media = shot({ type: "text", text: REMOVED_NOTE });
  expect(restoreRemovedMedia(media, "key")).toMatchObject({ restored: 1 });
  expect(media).toEqual(shot(image));
  const cleared = output("[Old tool result content cleared]");
  expect(restoreClearedOutputs(cleared, "key")).toMatchObject({ restored: 1 });
  expect(cleared).toEqual(output("long output ä"));
  expect(plan([big, { role: "assistant", content: "ok" }, { role: "user", content: "next" }])).toMatchObject({ kind: "continue", sent: 1 });
};
const TOKEN = "t".repeat(32);
const ask = (headers = {}) => GET(new Request("http://9router:20128/api/drain/state", { headers: { "x-drain-token": TOKEN, ...headers } }));

beforeEach(async () => { reset(); vi.stubEnv("DRAIN_TOKEN", TOKEN); vi.stubEnv("NINEROUTER_DOCKER", "1"); await fill(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("memory hand-over", () => {
  it("carries images, tool outputs and running threads over", () => {
    const lines = [...exportMemory()];
    reset();
    expect(lines.map(importMemoryLine)).toEqual([true, true, true]);
    expectKnown();
  });

  it("keeps what this process already has", () => {
    const [media] = exportMemory();
    expect(importMemoryLine(media)).toBe(false);
  });

  it("refuses entries it does not know", () => {
    for (const line of ["[\"other\",\"k\",{}]", "[\"threads\",\"k\",{\"id\":\"msg_1\",\"answer\":\"a\"}]", "[\"media\",\"k\",{\"block\":{\"type\":\"text\"}}]", "[\"threads\",1,{}]", "[\"media\",\"k\",null]"]) expect(importMemoryLine(line)).toBe(false);
    expect(() => importMemoryLine("{")).toThrow();
  });

  it("pulls everything from the old container, in chunks of any size", async () => {
    const bytes = new Uint8Array(await (await ask()).arrayBuffer());
    reset();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 1000) controller.enqueue(bytes.slice(i, i + 1000));
        controller.close();
      },
    }), { headers: { "content-type": "application/x-ndjson" } })));
    expect(await pullMemory({ resolve: async () => ({ address: "192.0.2.7" }) })).toMatchObject({ taken: 3 });
    expect(fetch).toHaveBeenCalledWith("http://9router:20128/api/drain/state", expect.objectContaining({ headers: { "x-drain-token": TOKEN } }));
    expectKnown();
  });

  it("answers a direct request although Next.js adds x-forwarded-for", async () => {
    expect((await ask({ "x-forwarded-for": "172.20.0.5" })).status).toBe(200);
  });

  it("starts empty when there is nobody to ask or the old version does not know the route", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 404 })));
    expect(await pullMemory({ resolve: async () => ({ address: "127.0.0.1" }) })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await pullMemory({ resolve: async () => ({ address: "192.0.2.7" }) })).toBeNull();
    expect(await pullMemory({ resolve: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } })).toBeNull();
    vi.stubEnv("DRAIN_TOKEN", "");
    expect(await pullMemory({ resolve: async () => ({ address: "192.0.2.7" }) })).toBeNull();
  });

  it.each([
    ["a wrong token", { "x-drain-token": "x".repeat(32) }],
    ["the reverse proxy", { "x-9r-via-proxy": "1" }],
  ])("gives nothing away to %s", async (_name, headers) => {
    const response = await ask(headers);
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("iVBOR");
  });
});
