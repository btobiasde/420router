// Free models: what counts as free, when a change is announced and when it is not.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "9router-free-"));
  process.env.DATA_DIR = dir;
  return { dir, settings: {}, record: vi.fn(async (events) => events) };
});
vi.mock("@/lib/localDb", () => ({ getSettings: async () => mocks.settings }));
vi.mock("@/shared/services/limitEventRecorder.js", () => ({ recordEvents: mocks.record }));

const free = await import("../../src/lib/modelCatalog/freeModels.js");
const HOOK = "https://discord.com/api/webhooks/111/secretAAA";
const [openrouter, zen] = free.SOURCES;
const T0 = Date.parse("2026-12-31T08:00:00Z");
const HOUR = 3600 * 1000;
const item = (model) => ({ model, name: model, context: 1000 });
const empty = () => ({ v: 1, sources: {}, models: {} });

const orModel = (id, pricing, output = ["text"]) => ({ id, name: `${id} (free)`, pricing, context_length: 5, created: 1, architecture: { input_modalities: ["text"], output_modalities: output }, supported_parameters: ["tools"] });
const ocModel = (id, input, output, extra = {}) => ({ id, name: id, type: "chat", modalities: { input: ["text"], output: ["text"] }, cost: { text: { input: { price: input }, output: { price: output } } }, ...extra });

let bodies;
let posts;

beforeEach(() => {
  free.resetFreeModels();
  fs.rmSync(free.FREE_FILE, { force: true });
  mocks.settings = {};
  mocks.record.mockClear();
  posts = [];
  bodies = {
    openrouter: { data: [orModel("a/one:free", { prompt: "0", completion: "0" })] },
    zen: { data: [ocModel("muse-ember-1.1-free", 0, 0), ocModel("paid", 1, 2)] },
    go: { data: [ocModel("paid", 1, 2), ocModel("go-free", 0, 0)] },
  };
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (String(url).includes("discord.com")) { posts.push(JSON.parse(init.body)); return { status: 204, ok: true }; }
    const body = String(url).includes("openrouter") ? bodies.openrouter : String(url).includes("/zen/") ? bodies.zen : bodies.go;
    if (body instanceof Error) throw body;
    return { ok: true, status: 200, json: async () => body };
  }));
});

afterAll(() => fs.rmSync(mocks.dir, { recursive: true, force: true }));

describe("what counts as free", () => {
  it("takes only text models without any price from OpenRouter", () => {
    const list = free.parseOpenRouter({ data: [
      orModel("a/one:free", { prompt: "0", completion: "0" }),
      orModel("a/paid", { prompt: "0.1", completion: "0" }),
      orModel("a/song", { prompt: "0", completion: "0" }, ["text", "audio"]),
      orModel("a/per-request", { prompt: "0", completion: "0", request: "0.01" }),
      orModel("a/unknown", {}),
      orModel("~a/latest:free", { prompt: "0", completion: "0" }),
    ] });
    expect(list.map((m) => m.model)).toEqual(["a/one:free"]);
    expect(list[0].name).toBe("a/one:free");
  });

  it("takes only chat models with a price of zero from OpenCode, whatever the name says", () => {
    const list = free.parseOpenCode({ data: [
      ocModel("muse-ember-1.1-free", 0, 0), ocModel("beam-contributor", 0, 0), ocModel("fake-free", 1, 1),
      ocModel("judge", 0, 0, { type: "decision" }), { id: "no-cost", type: "chat", modalities: { output: ["text"] } },
    ] });
    expect(list.map((m) => m.model)).toEqual(["muse-ember-1.1-free", "beam-contributor"]);
  });
});

describe("changes", () => {
  it("announces nothing on the first read", () => {
    const read = free.applyRead(empty(), zen, [item("x")], T0);
    expect(read.added).toEqual([]);
    expect(read.store.models["oc/x"].freeSince).toBeNull();
  });

  it("announces a new model once and an ended one after two reads without it", () => {
    let { store } = free.applyRead(empty(), zen, [item("x")], T0);
    let read = free.applyRead(store, zen, [item("x"), item("y")], T0 + HOUR);
    expect(read.added.map((m) => m.id)).toEqual(["oc/y"]);
    read = free.applyRead(read.store, zen, [item("x"), item("y")], T0 + 2 * HOUR);
    expect(read.added).toEqual([]);
    read = free.applyRead(read.store, zen, [item("x")], T0 + 3 * HOUR);
    expect(read.ended).toEqual([]);
    read = free.applyRead(read.store, zen, [item("x")], T0 + 4 * HOUR);
    expect(read.ended.map((m) => m.id)).toEqual(["oc/y"]);
    read = free.applyRead(read.store, zen, [item("x"), item("y")], T0 + 5 * HOUR);
    expect(read.added.map((m) => m.id)).toEqual(["oc/y"]);
    expect(read.store.models["oc/y"].endedAt).toBeNull();
  });

  it("forgets a single missed read", () => {
    let { store } = free.applyRead(empty(), zen, [item("x"), item("y")], T0);
    store = free.applyRead(store, zen, [item("x")], T0 + HOUR).store;
    store = free.applyRead(store, zen, [item("x"), item("y")], T0 + 2 * HOUR).store;
    expect(free.applyRead(store, zen, [item("x")], T0 + 3 * HOUR).ended).toEqual([]);
  });

  it("does not trust a catalog that suddenly lists nothing", () => {
    const { store } = free.applyRead(empty(), zen, [item("a"), item("b"), item("c")], T0);
    expect(free.applyRead(store, zen, [], T0 + HOUR)).toBeNull();
  });

  it("keeps sources apart", () => {
    const { store } = free.applyRead(empty(), zen, [item("x")], T0);
    const read = free.applyRead(store, openrouter, [item("x")], T0 + HOUR);
    expect(read.added).toEqual([]);
    expect(Object.keys(read.store.models)).toEqual(["oc/x", "openrouter/x"]);
  });
});

describe("a check", () => {
  it("survives a failing source and keeps its models", async () => {
    await free.checkFreeModels();
    bodies.zen = new Error("down");
    await free.checkFreeModels();
    await free.checkFreeModels();
    const data = free.describeFreeModels({ connections: [{ provider: "opencode-go" }] });
    expect(data.models.map((m) => m.id).sort()).toEqual(["oc/muse-ember-1.1-free", "ocg/go-free", "openrouter/a/one:free"]);
    expect(data.sources.find((s) => s.id === "opencode").error).toBe("Last check failed");
    expect(Object.fromEntries(data.models.map((m) => [m.id, m.connected]))).toEqual({ "oc/muse-ember-1.1-free": true, "ocg/go-free": true, "openrouter/a/one:free": false });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("logs a change always and posts to Discord only when switched on", async () => {
    mocks.settings = { claudeDiscordAlerts: { webhookUrl: HOOK } };
    await free.checkFreeModels();
    bodies.zen = { data: [...bodies.zen.data, ocModel("crux-alpha-free", 0, 0)] };
    await free.checkFreeModels();
    expect(mocks.record.mock.calls[0][0][0]).toMatchObject({ type: "free_model_added", provider: "opencode", accountName: "oc/crux-alpha-free" });
    expect(posts).toEqual([]);
    mocks.settings.freeModelAlerts = { enabled: true };
    bodies.zen = { data: [...bodies.zen.data, ocModel("second-free", 0, 0)] };
    await free.checkFreeModels();
    expect(posts).toHaveLength(1);
    expect(posts[0].embeds[0].description).toContain("oc/second-free");
    expect(posts[0].allowed_mentions).toEqual({ parse: [] });
  });

  it("names the combos that use a model, without steps that are off", async () => {
    await free.checkFreeModels();
    const combos = [
      { name: "used", steps: [{ model: "oc/muse-ember-1.1-free" }] },
      { name: "off", steps: [{ model: "oc/muse-ember-1.1-free", off: true }] },
      { name: "plain", models: ["oc/muse-ember-1.1-free"] },
    ];
    expect(free.describeFreeModels({ combos }).models.find((m) => m.source === "opencode").usedIn).toEqual(["used", "plain"]);
  });

  it("keeps a test result and survives a restart", async () => {
    await free.checkFreeModels();
    free.saveTestResult("oc/muse-ember-1.1-free", { ok: true, latencyMs: 900, status: 200, error: "secret" });
    free.resetFreeModels();
    const model = free.readStore().models["oc/muse-ember-1.1-free"];
    expect(model.test).toMatchObject({ ok: true, latencyMs: 900 });
    expect(JSON.stringify(model)).not.toContain("secret");
    expect(free.saveTestResult("oc/none", { ok: true })).toBeNull();
  });
});
