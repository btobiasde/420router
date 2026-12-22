import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  fetch: vi.fn(),
  getAdapter: vi.fn(),
  inserted: [],
  recent: vi.fn(() => []),
}));

vi.mock("@/lib/db/repos/connectionsRepo.js", () => ({
  getProviderConnections: mocks.getProviderConnections,
}));

vi.mock("../../src/lib/probes/store.js", () => ({
  ensureProbeStore: async () => ({
    insert(row) { mocks.inserted.push(row); },
    prune() {},
    recent: (query) => mocks.recent(query),
  }),
}));

vi.mock("@/lib/db/driver.js", () => ({ getAdapter: mocks.getAdapter }));

import {
  PROBE_PROMPT,
  PROBE_PROMPT_VERSION,
  PROBE_PROVIDER,
  isOpenScaleConnection,
  probeOne,
  probeTargets,
  runProbeOnce,
} from "../../src/lib/probes/runner.js";
import { getProbes } from "../../src/lib/probes/index.js";
import { aggregateProbes, buildSeries, summarize } from "../../src/lib/probes/aggregate.js";

const T0 = Date.parse("2026-12-22T10:00:00.000Z");
const MIN = 60 * 1000;
const DAY_MIN = 24 * 60;

function openscale(id, over = {}) {
  return {
    id,
    provider: "openscale-node-uuid",
    name: id,
    isActive: true,
    apiKey: `sk-${id}`,
    defaultModel: "gpt-6.3",
    providerSpecificData: { baseUrl: "https://openscale.so/v1" },
    ...over,
  };
}

function jsonChunk(obj) {
  return `data: ${JSON.stringify(obj)}\n`;
}

function contentChunk(text) {
  return jsonChunk({ choices: [{ delta: { content: text } }] });
}

function usageChunk(tokens) {
  return jsonChunk({ choices: [], usage: { completion_tokens: tokens } });
}

function streamBody(steps) {
  const encoder = new TextEncoder();
  let i = 0;
  return {
    getReader() {
      return {
        async read() {
          if (i >= steps.length) return { done: true, value: undefined };
          const step = steps[i++];
          if (step.afterMs) await vi.advanceTimersByTimeAsync(step.afterMs);
          return { done: false, value: encoder.encode(step.chunk) };
        },
      };
    },
  };
}

function okResponse(steps) {
  return { ok: true, status: 200, body: streamBody(steps), text: async () => "" };
}

function errorResponse(status, text) {
  return { ok: false, status, body: null, text: async () => text };
}

function resetRunnerState() {
  const g = globalThis.__probeRunner;
  if (g) Object.assign(g, { running: null, lastRunAt: null, lastError: null, pruneAt: 0, started: false });
  mocks.inserted.length = 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.clearAllMocks();
  resetRunnerState();
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRunnerState();
});

describe("probe targets", () => {
  it("only probes OpenScale connections", () => {
    const list = [
      openscale("a"),
      openscale("b", { provider: PROBE_PROVIDER, providerSpecificData: { baseUrl: "https://node.example/v1" } }),
      { id: "subq", provider: "subq-uuid", name: "subq.ai", isActive: true, apiKey: "sk-x", providerSpecificData: { baseUrl: "https://subq.ai/v1" } },
      { id: "claude", provider: "claude", name: "claude", isActive: true, apiKey: "sk-y", providerSpecificData: { baseUrl: "https://api.anthropic.com" } },
      openscale("off", { isActive: false }),
      openscale("nokey", { apiKey: "" }),
    ];
    expect(probeTargets(list).map((c) => c.id)).toEqual(["a", "b"]);
    expect(isOpenScaleConnection(list[2])).toBe(false);
    expect(isOpenScaleConnection(null)).toBe(false);
  });

  it("runProbeOnce returns [] for a non-OpenScale connection and probes only OpenScale targets", async () => {
    mocks.getProviderConnections.mockResolvedValue([
      openscale("a"),
      { id: "subq", provider: "subq-uuid", name: "subq.ai", isActive: true, apiKey: "sk-x", providerSpecificData: { baseUrl: "https://subq.ai/v1" } },
    ]);
    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("Hello") },
      { afterMs: 1200, chunk: usageChunk(100) },
      { chunk: "data: [DONE]\n" },
    ]));
    const none = await runProbeOnce({ connectionId: "subq" });
    expect(none).toEqual([]);
    expect(mocks.fetch).not.toHaveBeenCalled();

    const rows = await runProbeOnce();
    expect(rows.map((r) => r.connectionId)).toEqual(["a"]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0].promptVersion).toBe(PROBE_PROMPT_VERSION);
  });
});

describe("probeOne", () => {
  it("sends the fixed essay prompt with max_tokens 300 and X-Wait-For-Slot false", async () => {
    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("Hi") },
      { afterMs: 1000, chunk: usageChunk(120) },
    ]));
    await probeOne(openscale("a"));
    expect(PROBE_PROMPT).toBe("Write a detailed essay about the history of container shipping.");
    const [url, options] = mocks.fetch.mock.calls[0];
    expect(url).toBe("https://openscale.so/v1/chat/completions");
    expect(options.headers["X-Wait-For-Slot"]).toBe("false");
    expect(options.headers.Authorization).toBe("Bearer sk-a");
    const body = JSON.parse(options.body);
    expect(body.model).toBe("gpt-6.3");
    expect(body.messages).toEqual([{ role: "user", content: PROBE_PROMPT }]);
    expect(body.max_tokens).toBe(300);
    expect(body.stream).toBe(true);
  });

  it("ends generation at the last output chunk, not at a delayed [DONE] or stream end", async () => {
    mocks.fetch.mockResolvedValue(okResponse([
      { afterMs: 500, chunk: contentChunk("Con") },
      { afterMs: 1000, chunk: contentChunk("tainer") },
      { afterMs: 2000, chunk: contentChunk(" shipping") },
      { afterMs: 400, chunk: usageChunk(120) },
      { afterMs: 3000, chunk: "data: [DONE]\n" },
      { afterMs: 2000, chunk: "" },
    ]));
    const row = await probeOne(openscale("a"));
    expect(row.ok).toBe(true);
    expect(row.status).toBe("ok");
    expect(row.ttftMs).toBe(500);
    expect(row.genMs).toBe(3000);
    expect(row.totalMs).toBe(3500);
    expect(row.outputTokens).toBe(120);
    expect(row.tps).toBe(40);
    expect(row.promptVersion).toBe(PROBE_PROMPT_VERSION);
  });

  it("parses a final SSE line without a trailing newline", async () => {
    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("A") },
      { afterMs: 1000, chunk: contentChunk("B") },
      { afterMs: 500, chunk: `data: ${JSON.stringify({ choices: [], usage: { completion_tokens: 80 } })}` },
    ]));
    const row = await probeOne(openscale("a"));
    expect(row.ok).toBe(true);
    expect(row.outputTokens).toBe(80);
    expect(row.tps).toBe(80);
  });

  it("treats a 429 plan_slots_busy as busy, not as an error", async () => {
    mocks.fetch.mockResolvedValue(errorResponse(429, "{\"error\":\"plan_slots_busy\"}"));
    const row = await probeOne(openscale("a"));
    expect(row.ok).toBe(false);
    expect(row.status).toBe("busy");
    expect(row.error).toBe("All agent slots busy");
  });

  it("keeps a different 429 as an error", async () => {
    mocks.fetch.mockResolvedValue(errorResponse(429, "rate limit exceeded"));
    const row = await probeOne(openscale("a"));
    expect(row.ok).toBe(false);
    expect(row.status).toBe("error");
    expect(row.error).toBe("HTTP 429 rate limit exceeded");
  });

  it("keeps an HTTP 402 as an error", async () => {
    mocks.fetch.mockResolvedValue(errorResponse(402, "payment required"));
    const row = await probeOne(openscale("a"));
    expect(row.status).toBe("error");
    expect(row.ok).toBe(false);
  });

  it("returns null tok/s for short output or a short generation phase", async () => {
    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("x") },
      { afterMs: 1500, chunk: contentChunk("y") },
      { afterMs: 100, chunk: usageChunk(40) },
    ]));
    const shortTokens = await probeOne(openscale("a"));
    expect(shortTokens.ok).toBe(true);
    expect(shortTokens.outputTokens).toBe(40);
    expect(shortTokens.tps).toBeNull();

    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("x") },
      { afterMs: 250, chunk: contentChunk("y") },
      { afterMs: 50, chunk: usageChunk(120) },
    ]));
    const shortGen = await probeOne(openscale("a"));
    expect(shortGen.genMs).toBe(250);
    expect(shortGen.tps).toBeNull();

    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("x") },
      { afterMs: 500, chunk: contentChunk("y") },
      { afterMs: 10, chunk: usageChunk(50) },
    ]));
    const enough = await probeOne(openscale("a"));
    expect(enough.tps).toBe(100);
  });

  it("aborts after 45 seconds with a timeout error", async () => {
    mocks.fetch.mockImplementation((url, options) => new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => {
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        reject(err);
      });
    }));
    const pending = probeOne(openscale("a"));
    await vi.advanceTimersByTimeAsync(44_999);
    let settled = false;
    pending.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const row = await pending;
    expect(row.ok).toBe(false);
    expect(row.status).toBe("error");
    expect(row.error).toBe("Timeout after 45000 ms");
    expect(row.totalMs).toBe(45000);
  });

  it("turns an SSE error object into status error, not ok", async () => {
    mocks.fetch.mockResolvedValue(okResponse([
      { chunk: contentChunk("partial") },
      { afterMs: 500, chunk: jsonChunk({ error: { message: "upstream exploded" } }) },
    ]));
    const row = await probeOne(openscale("a"));
    expect(row.ok).toBe(false);
    expect(row.status).toBe("error");
    expect(row.error).toBe("upstream exploded");
  });
});

describe("aggregate", () => {
  const rows = [
    { id: "1", timestamp: new Date(T0 - 60 * MIN).toISOString(), connectionId: "b", accountName: "second", model: "m", ok: true, tps: 40, ttftMs: 500, totalMs: 3000, outputTokens: 200, status: "ok" },
    { id: "2", timestamp: new Date(T0 - 30 * MIN).toISOString(), connectionId: "a", accountName: "openscale", model: "m", ok: true, tps: 30, ttftMs: 400, totalMs: 3000, outputTokens: 150, status: "ok" },
    { id: "3", timestamp: new Date(T0 - 10 * MIN).toISOString(), connectionId: "a", accountName: "openscale", model: "m", ok: false, tps: null, status: "error" },
    { id: "4", timestamp: new Date(T0 - 5 * MIN).toISOString(), connectionId: "a", accountName: "openscale", model: "m", ok: false, tps: null, status: "busy" },
    { id: "5", timestamp: new Date(T0 - 2 * MIN).toISOString(), connectionId: "b", accountName: "second", model: "m", ok: true, tps: 45, ttftMs: 450, totalMs: 2500, outputTokens: 210, status: "ok" },
  ];

  it("never mixes accounts and sorts them by name", () => {
    const data = aggregateProbes(rows, { nowMs: T0 });
    expect(data.accounts.map((a) => a.accountName)).toEqual(["openscale", "second"]);
    expect(data.day).toBeUndefined();
    expect(data.week).toBeUndefined();
    expect(data.series).toBeUndefined();

    const [openscaleAcc, secondAcc] = data.accounts;
    expect(openscaleAcc.day.ok).toBe(1);
    expect(openscaleAcc.day.failed).toBe(1);
    expect(openscaleAcc.day.busy).toBe(1);
    expect(openscaleAcc.day.tpsMedian).toBe(30);
    expect(secondAcc.day.ok).toBe(2);
    expect(secondAcc.day.tpsMedian).toBe(45);
    expect(secondAcc.day.tpsP10).toBe(40);
    expect(secondAcc.week.tpsMedian).toBe(45);
    expect(secondAcc.series.day.length).toBe(288);
    expect(secondAcc.series.week.length).toBe(7 * 24 * 4);
  });

  it("gives each account its own series with null gaps", () => {
    const data = aggregateProbes(rows, { nowMs: T0 });
    const second = data.accounts.find((a) => a.accountName === "second");
    const openscale = data.accounts.find((a) => a.accountName === "openscale");
    const secondValues = second.series.day.filter((p) => p.tpsMedian !== null);
    const openscaleValues = openscale.series.day.filter((p) => p.tpsMedian !== null);
    expect(secondValues.map((p) => p.tpsMedian)).toEqual([40, 45]);
    expect(openscaleValues.map((p) => p.tpsMedian)).toEqual([30]);
    expect(second.series.day.some((p) => p.tpsMedian === null)).toBe(true);
    expect(second.series.day.some((p) => p.tpsMedian === 30)).toBe(false);
  });

  it("computes the success rate from ok and failed, ignoring busy", () => {
    const s = summarize([
      { ok: true }, { ok: true }, { ok: true },
      { ok: false, status: "error" },
      { ok: false, status: "busy" }, { ok: false, status: "busy" },
    ]);
    expect(s.count).toBe(6);
    expect(s.ok).toBe(3);
    expect(s.failed).toBe(1);
    expect(s.busy).toBe(2);
    expect(s.successRate).toBe(75);

    const onlyBusy = summarize([{ ok: false, status: "busy" }, { ok: false, status: "busy" }]);
    expect(onlyBusy.failed).toBe(0);
    expect(onlyBusy.successRate).toBeNull();

    expect(summarize([]).successRate).toBeNull();
  });

  it("reports tpsP10 as the slowest tenth", () => {
    const ok = Array.from({ length: 10 }, (_, i) => ({ ok: true, tps: (i + 1) * 10 }));
    const s = summarize(ok);
    expect(s.tpsMedian).toBe(60);
    expect(s.tpsP10).toBe(20);
    expect(s.tpsP90).toBe(100);
  });
});

describe("probe store", () => {
  it("returns the newest row of a full 7-day window of more than 20160 rows", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const { buildCreateTableSql, TABLES } = await import("../../src/lib/db/schema.js");
    const { createProbeStore } = await vi.importActual("../../src/lib/probes/store.js");

    const db = new DatabaseSync(":memory:");
    db.exec(buildCreateTableSql("probes", TABLES.probes));
    const statements = new Map();
    const prepare = (sql) => {
      if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
      return statements.get(sql);
    };
    const store = createProbeStore({
      run: (sql, params = []) => prepare(sql).run(...params),
      all: (sql, params = []) => prepare(sql).all(...params),
    });

    const since = new Date(T0 - 7 * 24 * 60 * MIN).toISOString();
    const total = 20161;
    db.exec("BEGIN");
    for (let i = 0; i < total - 1; i++) {
      store.insert({
        id: `old-${i}`,
        timestamp: new Date(T0 - 7 * 24 * 60 * MIN + i * 30 * 1000).toISOString(),
        connectionId: "a", accountName: "openscale", model: "m", promptVersion: PROBE_PROMPT_VERSION,
        ok: true, tps: 30, status: "ok",
      });
    }
    store.insert({
      id: "old-prompt",
      timestamp: new Date(T0 - 60 * 1000).toISOString(),
      connectionId: "a", accountName: "openscale", model: "m", promptVersion: 1,
      ok: true, tps: 999, status: "ok",
    });
    store.insert({
      id: "newest",
      timestamp: new Date(T0 - 10 * 1000).toISOString(),
      connectionId: "a", accountName: "openscale", model: "m", promptVersion: PROBE_PROMPT_VERSION,
      ok: true, tps: 40, status: "ok",
    });

    db.exec("COMMIT");

    const rows = store.recent({ sinceIso: since, promptVersion: PROBE_PROMPT_VERSION });
    expect(rows).toHaveLength(total);
    expect(rows[rows.length - 1].id).toBe("newest");
    expect(rows.some((r) => r.id === "old-prompt")).toBe(false);
    db.close();
  });
});

describe("getProbes window", () => {
  const DAY = DAY_MIN * MIN;
  let table;

  function probe(id, at, over = {}) {
    return {
      id, timestamp: new Date(at).toISOString(), connectionId: "a", accountName: "openscale", model: "m",
      ok: true, tps: 30, ttftMs: 900, totalMs: 10900, outputTokens: 300, status: "ok", ...over,
    };
  }

  beforeEach(() => {
    vi.useRealTimers();
    globalThis.__probeWindow.rows = [];
    globalThis.__probeWindow.loading = null;
    table = [];
    mocks.recent.mockImplementation(({ sinceIso, untilIso }) => table
      .filter((r) => r.timestamp >= sinceIso && (!untilIso || r.timestamp < untilIso))
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp)));
  });

  it("loads the whole week in day-sized chunks without losing or repeating rows", async () => {
    for (let i = 0; i <= 7 * 24; i++) table.push(probe(`h${i}`, T0 - i * 60 * MIN));
    table.push(probe("too-old", T0 - 7 * DAY - 1));
    const data = await getProbes({ nowMs: T0 });
    expect(data.accounts[0].week.count).toBe(7 * 24 + 1);
    expect(data.accounts[0].day.count).toBe(25);
    expect(data.recent[0].id).toBe("h0");
    expect(mocks.recent.mock.calls.length).toBeGreaterThanOrEqual(7);
  });

  it("then reads only new rows, picks up late inserts and drops expired ones", async () => {
    table.push(probe("expires", T0 - 7 * DAY + MIN), probe("a1", T0 - 5 * MIN));
    await getProbes({ nowMs: T0 });
    mocks.recent.mockClear();
    table.push(probe("late", T0 - 6 * MIN), probe("new", T0 + 2 * MIN));
    const data = await getProbes({ nowMs: T0 + 3 * MIN });
    expect(mocks.recent).toHaveBeenCalledTimes(1);
    expect(Date.parse(mocks.recent.mock.calls[0][0].sinceIso)).toBe(T0 - 15 * MIN);
    expect(data.recent.map((r) => r.id)).toEqual(["new", "a1", "late"]);
    expect(data.accounts[0].week.count).toBe(3);
  });

  it("shares one load between concurrent requests and filters by account", async () => {
    table.push(probe("a1", T0 - MIN), probe("b1", T0 - MIN, { connectionId: "b", accountName: "second" }));
    const [all, one] = await Promise.all([getProbes({ nowMs: T0 }), getProbes({ nowMs: T0, connectionId: "b" })]);
    expect(all.accounts).toHaveLength(2);
    expect(one.accounts.map((a) => a.accountName)).toEqual(["second"]);
    expect(mocks.recent.mock.calls.length).toBeLessThanOrEqual(8);
  });
});
