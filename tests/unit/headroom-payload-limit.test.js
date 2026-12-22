import { afterEach, describe, expect, it, vi } from "vitest";
import { compressWithHeadroom, DEFAULT_MAX_PAYLOAD_BYTES, SKIP_PAYLOAD_TOO_LARGE } from "../../open-sse/rtk/headroom.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

// Large payloads were measured to blow the router's timeout most of the time,
// so they are skipped before the network call instead of waiting it out.

const big = (bytes) => "x".repeat(bytes);

function openaiBody(toolText) {
  return {
    model: "gpt-x",
    messages: [
      { role: "user", content: "run it" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "run", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: toolText },
    ],
  };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("headroom payload size limit", () => {
  it("defaults to 256 KB", () => {
    expect(DEFAULT_MAX_PAYLOAD_BYTES).toBe(256 * 1024);
  });

  it("skips an oversized payload without calling the proxy", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const diagnostics = {};
    const body = openaiBody(big(300 * 1024));
    const original = JSON.stringify(body);
    const res = await compressWithHeadroom(body, { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, diagnostics });
    expect(res).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(diagnostics.reason).toMatch(new RegExp(`^${SKIP_PAYLOAD_TOO_LARGE}`));
    expect(JSON.stringify(body)).toBe(original);
  });

  it("still calls the proxy below the limit", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    await compressWithHeadroom(openaiBody(big(20 * 1024)), { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, diagnostics: {} });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("honours a configured limit", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const diagnostics = {};
    await compressWithHeadroom(openaiBody(big(20 * 1024)), { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, maxPayloadBytes: 1024, diagnostics });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(diagnostics.reason).toMatch(/^payload too large/);
  });

  it("falls back to the default for invalid limits", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    await compressWithHeadroom(openaiBody(big(20 * 1024)), { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, maxPayloadBytes: -5, diagnostics: {} });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("headroom proxy token", () => {
  afterEach(() => { delete process.env.HEADROOM_PROXY_TOKEN; });

  it("sends x-headroom-proxy-token when HEADROOM_PROXY_TOKEN is set", async () => {
    process.env.HEADROOM_PROXY_TOKEN = "s3cret";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    await compressWithHeadroom(openaiBody("hello"), { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, diagnostics: {} });
    expect(fetchSpy.mock.calls[0][1].headers["x-headroom-proxy-token"]).toBe("s3cret");
  });

  it("sends no token header without the env var", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    await compressWithHeadroom(openaiBody("hello"), { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, diagnostics: {} });
    expect(fetchSpy.mock.calls[0][1].headers["x-headroom-proxy-token"]).toBeUndefined();
  });

  it("never puts the token into diagnostics", async () => {
    process.env.HEADROOM_PROXY_TOKEN = "s3cret";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
    const diagnostics = {};
    await compressWithHeadroom(openaiBody("hello"), { enabled: true, url: "http://headroom:8787", model: "m", format: FORMATS.OPENAI, diagnostics });
    expect(JSON.stringify(diagnostics)).not.toContain("s3cret");
  });
});
