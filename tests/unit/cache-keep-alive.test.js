import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const net = vi.hoisted(() => ({
  proxyAwareFetch: vi.fn(),
  isDraining: vi.fn(() => false),
  recordClaudeUtilization: vi.fn(),
}));

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: () => ({
    buildHeaders: (credentials, stream, url, model, body) => ({
      "x-test-token": credentials.accessToken,
      "x-beta": credentials.rawHeaders?.["anthropic-beta"] || "",
    }),
  }),
}));
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: net.proxyAwareFetch }));
vi.mock("../../open-sse/services/liveSessions.js", () => ({ isDraining: net.isDraining }));
vi.mock("../../open-sse/services/usageCaps.js", () => ({ recordClaudeUtilization: net.recordClaudeUtilization }));

import {
  KEEP_ALIVE_DEFAULTS,
  normalizeKeepAliveSettings,
  configureKeepAlive,
  resetKeepAlive,
  captureKeepAlive,
  keepAliveStatus,
  pingNow,
  keepWarm,
  stopKeepAlive,
  resumeKeepAlive,
  __test__,
} from "../../open-sse/services/cacheKeepAlive.js";

const T0 = 1_800_000_000_000;
const MIN = 60000;
const KEY = "s1|c1";

let settings;
let deps;
let logSpy;
let warnSpy;

function setup(overrides = {}) {
  resetKeepAlive();
  net.proxyAwareFetch.mockReset().mockImplementation(() => Promise.resolve(sseResponse({ read: 299000, write: 0 })));
  net.isDraining.mockReset().mockReturnValue(false);
  net.recordClaudeUtilization.mockReset();
  settings = { enabled: true, idleMinutes: 55, maxPings: 1, minContextTokens: 100000, ...overrides };
  deps = {
    loadSettings: async () => settings,
    resolveCredentials: vi.fn(async () => ({ accessToken: "tok", connectionId: "c1" })),
    bookUsage: vi.fn(),
    noteSession: vi.fn(),
    providerOverrides: async () => null,
  };
  configureKeepAlive(deps);
}

function sseResponse({ read = 0, write = 0, input = 3 } = {}) {
  const start = `event: message_start\ndata: ${JSON.stringify({
    type: "message_start",
    message: { usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 1 } },
  })}\n\n`;
  const more = `event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"x"}}\n\n`;
  return new Response(start + more, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const BASE = {
  sessionId: "s1",
  conversationId: "c1",
  provider: "claude",
  model: "claude-opus-5-6",
  connectionId: "c1",
  apiKey: "sk-test",
  apiKeyId: "k1",
  apiKeyName: "key",
  clientTool: "claude",
  rawHeaders: { authorization: "Bearer secret", "anthropic-beta": "b1" },
  url: "https://api.anthropic.com/v1/messages",
  body: { model: "claude-opus-5-6", max_tokens: 64000, stream: true, thinking: { type: "adaptive" }, messages: [{ role: "user", content: "hi" }] },
  dispatchAt: T0,
};

function remember(overrides = {}) {
  return captureKeepAlive({ ...BASE, ...overrides });
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const bodyOf = (call = 0) => JSON.parse(net.proxyAwareFetch.mock.calls[call][1].body);

async function stored(key = KEY) {
  await tick();
  const entry = __test__.g.entries.get(key);
  expect(entry).toBeTruthy();
  await __test__.snapshot(entry, normalizeKeepAliveSettings(settings));
  return entry;
}

beforeEach(() => {
  // keepWarm and pingNow read the wall clock; pin it to T0 so explicit `now` values line up.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  setup();
});

afterEach(() => {
  resetKeepAlive();
  logSpy.mockRestore();
  warnSpy.mockRestore();
  vi.useRealTimers();
});

describe("cacheKeepAlive", () => {
  it("1. normalizes settings and clamps limits", () => {
    expect(normalizeKeepAliveSettings(null)).toEqual(KEEP_ALIVE_DEFAULTS);
    expect(normalizeKeepAliveSettings(null)).toEqual({
      enabled: false, idleMinutes: 55, maxPings: 1, minContextTokens: 200000, excludedKeyIds: [], maxStoreMb: 512,
    });
    expect(normalizeKeepAliveSettings({ ...KEEP_ALIVE_DEFAULTS, idleMinutes: 500 }).idleMinutes).toBe(58);
    expect(normalizeKeepAliveSettings({ ...KEEP_ALIVE_DEFAULTS, idleMinutes: 1 }).idleMinutes).toBe(10);
    expect(normalizeKeepAliveSettings({ ...KEEP_ALIVE_DEFAULTS, maxPings: 0 }).maxPings).toBe(1);
  });

  it("2. returns null for unsupported providers and missing identifiers", () => {
    expect(remember({ provider: "openai" })).toBeNull();
    expect(remember({ sessionId: "" })).toBeNull();
    expect(remember({ conversationId: undefined })).toBeNull();
    expect(__test__.g.entries.size).toBe(0);
  });

  it("3. drops an entry below the minimum context", async () => {
    const settle = remember();
    settle({ prompt: 50000, read: 49000, write: 500 });
    await tick();
    expect(__test__.g.entries.size).toBe(0);
  });

  it("4. pings at T0 + 55 min + 1 s with the stored request and books the usage", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    const entry = await stored();
    const url = entry.url;

    await __test__.scan(T0 + 54 * MIN);
    expect(net.proxyAwareFetch).not.toHaveBeenCalled();

    await __test__.scan(T0 + 55 * MIN + 1000);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, options] = net.proxyAwareFetch.mock.calls[0];
    expect(calledUrl).toBe(url);
    expect(options.headers["x-test-token"]).toBe("tok");
    expect(options.headers["x-beta"]).toBe("b1");
    const body = bodyOf(0);
    expect(body.max_tokens).toBe(1);
    expect(body.messages).toEqual(BASE.body.messages);
    expect(body.thinking).toEqual(BASE.body.thinking);
    expect(deps.resolveCredentials).toHaveBeenCalledWith("claude", "c1", "claude-opus-5-6");

    expect(deps.bookUsage).toHaveBeenCalledTimes(1);
    expect(deps.bookUsage.mock.calls[0][0].usage.cache_read_input_tokens).toBe(299000);
    const status = await keepAliveStatus(T0 + 55 * MIN + 1000);
    expect(status.stats.pings).toBe(1);
    expect(status.stats.hits).toBe(1);
    expect(status.conversations[0].lastPing.result).toBe("hit");
  });

  it("5a. does not send a second ping when maxPings is 1", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 55 * MIN + 1000);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
    await __test__.scan(T0 + 111 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
  });

  it("5b. sends a second ping at T0 + 111 min when maxPings is 3", async () => {
    setup({ maxPings: 3 });
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 55 * MIN + 1000);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
    await __test__.scan(T0 + 111 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(2);
  });

  it("6. sends nothing too late and drops the entry after the cache TTL", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 59 * MIN + 30000);
    expect(net.proxyAwareFetch).not.toHaveBeenCalled();
    await __test__.scan(T0 + 61 * MIN);
    expect(__test__.g.entries.has(KEY)).toBe(false);
  });

  it("7. keeps max_tokens for a fixed thinking budget", async () => {
    const body = { ...BASE.body, max_tokens: 32000, thinking: { type: "enabled", budget_tokens: 10000 } };
    const settle = remember({ body });
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
    expect(bodyOf(0).max_tokens).toBe(32000);
  });

  it("8. never stores the authorization header", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await tick();
    const entry = __test__.g.entries.get(KEY);
    expect(entry.rawHeaders).not.toHaveProperty("authorization");
    expect(Object.keys(entry.rawHeaders).map((name) => name.toLowerCase())).not.toContain("authorization");
    expect(entry.rawHeaders["anthropic-beta"]).toBe("b1");
  });

  it("9. pauses after three misses and resumes on demand", async () => {
    net.proxyAwareFetch.mockImplementation(() => Promise.resolve(sseResponse({ read: 0, write: 300000 })));
    for (const conversationId of ["c1", "c2", "c3", "c4"]) {
      const settle = remember({ conversationId });
      settle({ prompt: 300000, read: 0, write: 300000 });
    }
    await tick();
    for (const conversationId of ["c1", "c2", "c3", "c4"]) {
      await __test__.snapshot(__test__.g.entries.get(`s1|${conversationId}`), normalizeKeepAliveSettings(settings));
    }
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(3);
    expect((await keepAliveStatus(T0 + 56 * MIN)).paused).not.toBeNull();
    await __test__.scan(T0 + 56 * MIN + 1000);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(3);
    resumeKeepAlive();
    expect((await keepAliveStatus(T0 + 56 * MIN)).paused).toBeNull();
  });

  it("10. resends with the original max_tokens on 400 and remembers the model", async () => {
    net.proxyAwareFetch
      .mockImplementationOnce(() => Promise.resolve(new Response(JSON.stringify({ type: "error", error: { message: "max_tokens" } }), { status: 400, headers: { "content-type": "application/json" } })))
      .mockImplementation(() => Promise.resolve(sseResponse({ read: 299000, write: 0 })));
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(2);
    expect(bodyOf(1).max_tokens).toBe(64000);

    const next = remember({ conversationId: "c2" });
    next({ prompt: 300000, read: 290000, write: 10000 });
    await tick();
    await __test__.snapshot(__test__.g.entries.get("s1|c2"), normalizeKeepAliveSettings(settings));
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(3);
    expect(bodyOf(2).max_tokens).toBe(64000);
  });

  it("11. drops an entry whose api key is excluded", async () => {
    setup({ excludedKeyIds: ["k1"] });
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await tick();
    expect(__test__.g.entries.size).toBe(0);
  });

  it("12. stop blocks the ping, keepWarm re-enables it beyond maxPings", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    stopKeepAlive("s1");
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).not.toHaveBeenCalled();
    keepWarm("s1", 4);
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
    await __test__.scan(T0 + 111 * MIN);
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(2);
  });

  it("13. sends nothing while draining", async () => {
    net.isDraining.mockReturnValue(true);
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).not.toHaveBeenCalled();
  });

  it("14. skips when credentials are unavailable and stops after two attempts", async () => {
    deps.resolveCredentials.mockResolvedValue(null);
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 56 * MIN);
    expect(net.proxyAwareFetch).not.toHaveBeenCalled();
    let status = await keepAliveStatus(T0 + 56 * MIN);
    expect(status.log.some((row) => row.result === "skipped")).toBe(true);
    expect(status.log.filter((row) => row.result === "skipped")).toHaveLength(1);

    await __test__.scan(T0 + 58 * MIN);
    status = await keepAliveStatus(T0 + 58 * MIN);
    expect(status.log.filter((row) => row.result === "skipped")).toHaveLength(2);

    await __test__.scan(T0 + 58 * MIN + 30000);
    status = await keepAliveStatus(T0 + 58 * MIN + 30000);
    expect(status.log.filter((row) => row.result === "skipped")).toHaveLength(2);
    expect(net.proxyAwareFetch).not.toHaveBeenCalled();
    expect(deps.resolveCredentials).toHaveBeenCalledTimes(2);
  });

  it("15. counts a returning conversation and its saved tokens", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await stored();
    await __test__.scan(T0 + 56 * MIN);
    expect((await keepAliveStatus(T0 + 56 * MIN)).stats.hits).toBe(1);

    const again = remember({ dispatchAt: T0 + 100 * MIN });
    again({ prompt: 301000, read: 299000, write: 2000 });
    const status = await keepAliveStatus(T0 + 100 * MIN);
    expect(status.stats.returns).toBe(1);
    expect(status.stats.savedTokens).toBe(299000);
  });

  it("16. drops the entry when the request failed", async () => {
    const settle = remember();
    settle(null);
    expect(__test__.g.entries.size).toBe(0);
  });

  it("17. pingNow sends the request without a prior snapshot", async () => {
    const settle = remember();
    settle({ prompt: 300000, read: 290000, write: 10000 });
    await tick();
    const result = await pingNow("s1");
    expect(result).toEqual({ result: "hit" });
    expect(net.proxyAwareFetch).toHaveBeenCalledTimes(1);
  });
});
