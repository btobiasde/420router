import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchMock = vi.fn();
vi.mock("../../open-sse/utils/proxyFetch.js", async (orig) => ({ ...(await orig()), proxyAwareFetch: (...a) => fetchMock(...a) }));

const { DefaultExecutor } = await import("../../open-sse/executors/default.js");
await import("../translator/registerAll.js");
const { FORMATS } = await import("../../open-sse/translator/formats.js");
const { createSSETransformStreamWithLogger, createPassthroughStreamWithLogger } = await import("../../open-sse/utils/stream.js");
const { canonicalizeUsage } = await import("../../open-sse/utils/usageTracking.js");

const PROVIDER = "openai-compatible-chat-test";
const creds = (host) => ({ apiKey: "k", providerSpecificData: { baseUrl: `https://${host}/v1` } });
const body = (extra = {}) => ({ model: "m", messages: [{ role: "user", content: "hi" }], stream: true, ...extra });
const transform = (b, stream = true, provider = PROVIDER) => new DefaultExecutor(provider).transformRequest("m", b, stream, creds("a.test"));

describe("include_usage on openai-compatible nodes", () => {
  beforeEach(() => fetchMock.mockReset());

  it("is added to streams only and leaves the caller's body alone", () => {
    const b = body();
    expect(transform(b).stream_options).toEqual({ include_usage: true });
    expect(b.stream_options).toBeUndefined();
    expect(transform(body({ stream: false }), false).stream_options).toBeUndefined();
    expect(transform(body({ stream_options: { include_usage: false } })).stream_options).toEqual({ include_usage: false });
    expect(transform(body(), true, "openai").stream_options).toBeUndefined();
  });

  it("is dropped for good when the endpoint rejects it", async () => {
    const bodies = [];
    fetchMock.mockImplementation(async (url, init) => {
      if (!String(url).includes("strict.test")) return new Response("{}", { status: 404 });
      bodies.push(JSON.parse(init.body));
      return bodies.at(-1).stream_options
        ? new Response('{"error":"Unknown parameter: stream_options"}', { status: 400 })
        : new Response("ok", { status: 200 });
    });
    const run = () => new DefaultExecutor(PROVIDER).execute({ model: "m", body: body(), stream: true, credentials: creds("strict.test") });
    expect((await run()).response.status).toBe(200);
    expect((await run()).response.status).toBe(200);
    expect(bodies.map((b) => !!b.stream_options)).toEqual([true, false, false]);
  });

  it("passes other 400 answers through without a second request", async () => {
    fetchMock.mockImplementation(async () => new Response('{"error":"context too long"}', { status: 400 }));
    const { response } = await new DefaultExecutor(PROVIDER).execute({ model: "m", body: body(), stream: true, credentials: creds("b.test") });
    expect(await response.text()).toContain("context too long");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("b.test"))).toHaveLength(1);
  });
});

const line = (o) => `data: ${JSON.stringify({ id: "chatcmpl-12345678", object: "chat.completion.chunk", created: 1, model: "m", ...o })}\n\n`;
const STREAM = [
  line({ choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] }),
  line({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 90000, completion_tokens: 0, total_tokens: 90000, estimated: true } }),
  line({ choices: [], usage: { prompt_tokens: 60000, completion_tokens: 12, total_tokens: 60012, prompt_tokens_details: { cached_tokens: 58000 } } }),
  "data: [DONE]\n\n",
].join("");

async function run(make) {
  let stored = null;
  const input = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(STREAM)); c.close(); } });
  const textOut = await new Response(input.pipeThrough(make((_c, usage) => { stored = usage; }))).text();
  return { textOut, usage: canonicalizeUsage(stored) };
}
const passthrough = (clientBody) => (done) => createPassthroughStreamWithLogger(PROVIDER, null, "m", null, clientBody, done, null, null, FORMATS.OPENAI);
const EXPECTED = { prompt_tokens: 60000, cached_tokens: 58000, completion_tokens: 12 };

describe("real usage replaces an upstream estimate", () => {
  it("Claude client", async () => {
    const { usage } = await run((done) => createSSETransformStreamWithLogger(FORMATS.OPENAI, FORMATS.CLAUDE, PROVIDER, null, null, "m", null, body(), done));
    expect(usage).toMatchObject(EXPECTED);
  });

  it("OpenAI client that did not ask for usage gets no chunk without choices", async () => {
    const { usage, textOut } = await run(passthrough(body()));
    expect(usage).toMatchObject(EXPECTED);
    expect(textOut).not.toContain('"choices":[]');
    expect(textOut).toContain("[DONE]");
  });

  it("OpenAI client that asked still gets the usage chunk", async () => {
    const { usage, textOut } = await run(passthrough(body({ stream_options: { include_usage: true } })));
    expect(usage).toMatchObject(EXPECTED);
    expect(textOut).toContain('"cached_tokens":58000');
  });
});
