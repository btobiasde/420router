import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "9r-models-"));
const previousDataDir = process.env.DATA_DIR;
process.env.DATA_DIR = dataDir;

const auth = vi.hoisted(() => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/auth/currentUser", () => auth);

const day = (ago) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
const model = (name, family, ago, extra = {}) => ({
  name, family, release_date: day(ago), modalities: { input: ["text", "image"], output: ["text"] },
  limit: { context: 1000000, output: 128000 }, ...extra,
});

const upstream = {
  anthropic: { models: {
    "claude-opus-5-6": model("Claude Opus 5.6", "claude-opus", 1),
    "claude-sonnet-5-6": model("Claude Sonnet 5.6", "claude-sonnet", 1),
    "claude-opus-5-5": model("Claude Opus 5.5", "claude-opus", 90),
    "claude-opus-5": model("Claude Opus 5", "claude-opus", 150),
    "claude-ancient": model("Claude Ancient", "claude-opus", 700),
  } },
  openai: { models: {
    "gpt-6.3-astra": model("GPT-6.3 Astra", "gpt-astra", 11),
    "gpt-6.3-astra-healthcare": model("GPT-6.3 Astra Healthcare", "gpt-astra", 11),
    "gpt-image-9": model("GPT Image 9", "gpt-image", 5, { modalities: { output: ["image"] } }),
    "gpt-unrouted": model("GPT Unrouted", "gpt-x", 3),
  } },
  deepseek: { models: { "deepseek-v4.1-flash": model("DeepSeek V4.1 Flash", "deepseek-flash", 20) } },
  alibaba: { models: { "deepseek-v4.1-flash-1214": model("Resold DeepSeek", "deepseek-flash", 2) } },
  "opencode-go": { models: { "deepseek-v4.1-flash": model("DeepSeek V4.1 Flash", "deepseek-flash", 20) } },
  openrouter: { models: { "anthropic/claude-opus-5.6": model("Opus via gateway", "claude-opus", 0) } },
};

const stores = {};
let releasesLib;
let overview;
let sync;
let db;
let getModelInfo;

beforeAll(async () => {
  releasesLib = await import("../../src/lib/modelCatalog/releases.js");
  overview = await import("../../src/lib/modelCatalog/overview.js");
  sync = await import("../../src/lib/modelCatalog/sync.js");
  db = await import("../../src/lib/db/index.js");
  ({ getModelInfo } = await import("../../src/sse/services/model.js"));
  stores.pinned = await import("../../src/app/api/models/pinned/route.js");
  stores.overview = await import("../../src/app/api/models/overview/route.js");

  await db.createProviderConnection({ provider: "claude", authType: "apikey", name: "c", apiKey: "k" });
  await db.createProviderConnection({ provider: "codex", authType: "apikey", name: "x", apiKey: "k" });
  const node = await db.createProviderNode({ type: "openai-compatible", name: "OpenScale", prefix: "os", apiType: "chat", baseUrl: "http://127.0.0.1:1/v1" });
  await db.createProviderConnection({
    provider: node.id, authType: "apikey", name: "os", apiKey: "k",
    providerSpecificData: { prefix: "os", baseUrl: "http://127.0.0.1:1/v1", enabledModels: ["deepseek/deepseek-v4.1-flash"] },
  });
  stores.nodeId = node.id;
  await db.createCombo({ name: "coding", models: ["cc/claude-opus-5-6", "cx/gpt-6.3-astra"] });
});

afterAll(() => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
});

beforeEach(() => {
  auth.requireAdmin.mockResolvedValue({ role: "admin" });
  overview.resetOverviewCache();
});

const writeReleases = () => fs.writeFileSync(
  releasesLib.RELEASES_FILE,
  JSON.stringify(releasesLib.buildReleases(upstream, ["claude", "codex", "openrouter"], sync.PROVIDER_ALIASES))
);

describe("id matching", () => {
  const modelKey = (id) => releasesLib.modelKey(id);

  it("joins spellings of the same model", () => {
    for (const id of ["claude-opus-5.6", "anthropic/claude-opus-5-6", "claude-opus-5-6-20261221", "us.anthropic.claude-opus-5-6-v1:0", "Claude-Opus-5-6:free"]) {
      expect(modelKey(id)).toBe("claude-opus-5-6");
    }
  });

  it("keeps different models apart", () => {
    const keys = ["claude-opus-5", "claude-opus-5-5", "claude-opus-5-fast", "gpt-6", "gpt-6-mini", "gpt-6-luna-healthcare", "gpt-6-luna", "gpt-6-luna[1m]"].map(modelKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("flags specialised variants", () => {
    for (const id of ["gpt-6-luna-healthcare", "gpt-daybreak-cyber", "gpt-image-2", "x-tts", "text-embedding-3", "m:batch", "m-free", "claude-opus-5-fast", "gpt-6-sol[1m]", "MiniMax-M4-Highspeed"]) {
      expect(releasesLib.isSpecialised(id)).toBe(true);
    }
    for (const id of ["claude-opus-5-6", "gpt-6.3-astra", "gemini-3.5-flash-lite"]) expect(releasesLib.isSpecialised(id)).toBe(false);
  });
});

describe("release file", () => {
  it("keeps recent text models of makers and known providers, maps codex to openai", () => {
    const { models } = releasesLib.buildReleases(upstream, ["codex"], sync.PROVIDER_ALIASES);
    expect(models["claude-opus-5-6"]).toMatchObject({ name: "Claude Opus 5.6", maker: "Anthropic" });
    expect(models["claude-ancient"]).toBeUndefined();
    expect(models["gpt-image-9"]).toBeUndefined();
    expect(sync.PROVIDER_ALIASES.codex).toBeUndefined();
  });

  it("does not credit a reseller as maker and merges one name under two ids", () => {
    const { models } = releasesLib.buildReleases(upstream, ["opencode-go"], sync.PROVIDER_ALIASES);
    expect(models["deepseek-v4-1-flash-1214"].maker).toBeUndefined();
    const renamed = { "deepseek-flash": models["deepseek-v4-1-flash"], "deepseek-v4-1-flash": { ...models["deepseek-v4-1-flash"], maker: undefined } };
    const entries = [{ kind: "model", id: "ocg/deepseek-v4.1-flash", model: "deepseek-v4.1-flash", provider: "opencode-go", connected: true }];
    const rows = overview.buildReleaseRows(renamed, entries);
    expect(rows).toHaveLength(1);
    expect(rows[0].available.map((hit) => hit.id)).toEqual(["ocg/deepseek-v4.1-flash"]);
  });

  it("is created on an installation whose catalog did not change", async () => {
    const override = await import("../../open-sse/providers/catalogOverride.js");
    fs.writeFileSync(override.CATALOG_FILE, JSON.stringify({ v: override.CATALOG_VERSION, etag: "W/\"a\"", models: {}, providers: {} }));
    const realFetch = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (_url, options) => {
      sent.push(options.headers);
      if (options.headers["if-none-match"]) return { ok: false, status: 304, headers: new Map() };
      return { ok: true, status: 200, headers: new Map([["etag", "W/\"b\""]]), json: async () => upstream };
    };
    try {
      vi.useFakeTimers();
      sync.startModelCatalogSync();
      vi.useRealTimers();
      expect((await sync.syncModelCatalog()).status).toBe("updated");
      expect(fs.existsSync(releasesLib.RELEASES_FILE)).toBe(true);
      expect((await sync.syncModelCatalog()).status).toBe("unchanged");
    } finally {
      globalThis.fetch = realFetch;
      override.invalidateCatalog();
    }
    expect(sent[0]["if-none-match"]).toBeUndefined();
    expect(sent[1]["if-none-match"]).toBe("W/\"b\"");
  });
});

describe("overview", () => {
  it("works without the release file", async () => {
    fs.rmSync(releasesLib.RELEASES_FILE, { force: true });
    const data = await overview.getModelsOverview();
    expect(data.releases).toEqual([]);
    expect(data.catalogSyncedAt).toBeNull();
    expect(data.models.find((m) => m.id === "cc/claude-opus-5-6")).toMatchObject({ releaseDate: null, connected: true });
  });

  it("generates ids the router resolves to the listed provider and model", async () => {
    writeReleases();
    const { models } = await overview.getModelsOverview({ all: true });
    expect(models.length).toBeGreaterThan(50);
    const ids = models.map((m) => m.id);
    for (const id of ["cc/claude-opus-5-6", "cc/claude-sonnet-5-6", "cx/gpt-6.3-astra", "os/deepseek/deepseek-v4.1-flash", "coding"]) expect(ids).toContain(id);
    const wrong = [];
    for (const entry of models) {
      const info = await getModelInfo(entry.id);
      const expected = entry.kind === "combo" ? { provider: null, model: entry.id } : { provider: entry.provider, model: entry.model };
      if (info.provider !== expected.provider || info.model !== expected.model) wrong.push([entry.id, info.provider, info.model]);
    }
    expect(wrong).toEqual([]);
  });

  it("lists only connected providers unless asked, with availability per release", async () => {
    writeReleases();
    const data = await overview.getModelsOverview();
    expect(data.models.every((m) => m.connected)).toBe(true);
    const all = await overview.getModelsOverview({ all: true });
    expect(all.models.some((m) => !m.connected)).toBe(true);

    const names = data.releases.map((r) => r.name);
    expect(names.filter((n) => n === "Claude Opus 5.6")).toHaveLength(1);
    expect(names).not.toContain("Opus via gateway");
    expect(names).toContain("GPT-6.3 Astra Healthcare");
    expect(names).not.toContain("Claude Opus 5");
    const opus = data.releases.find((r) => r.name === "Claude Opus 5.6");
    expect(opus.available[0]).toMatchObject({ id: "cc/claude-opus-5-6", connected: true });
    expect(data.releases.find((r) => r.name === "GPT Unrouted").available).toEqual([]);
  });

  it("picks the newest model per family and used combos, without specialised ones", async () => {
    writeReleases();
    const adapter = await (await import("../../src/lib/db/driver.js")).getAdapter();
    adapter.run(
      `INSERT INTO usageHistory(timestamp, provider, model, meta) VALUES(?, ?, ?, ?)`,
      [new Date().toISOString(), "claude", "claude-opus-5-6", JSON.stringify({ requestedModel: "coding" })]
    );
    const data = await overview.getModelsOverview();
    const ids = data.main.map((m) => m.id);
    expect(data.mainSource).toBe("auto");
    expect(ids).toContain("cc/claude-opus-5-6");
    expect(ids).toContain("cc/claude-sonnet-5-6");
    expect(ids).toContain("cx/gpt-6.3-astra");
    expect(ids).toContain("coding");
    expect(ids).not.toContain("cc/claude-opus-5-5");
    expect(ids.some((id) => /healthcare|image|\[1m\]/.test(id))).toBe(false);
    expect(ids.length).toBeLessThanOrEqual(12);
    expect(data.main.find((m) => m.id === "cc/claude-opus-5-6").requests7d).toBe(1);
  });
});

describe("pinned models", () => {
  const put = (body) => stores.pinned.PUT(new Request("http://localhost/api/models/pinned", { method: "PUT", body: JSON.stringify(body) }));

  it("rejects invalid input", async () => {
    for (const body of [{}, { ids: "a" }, { ids: [1] }, { ids: [""] }, { ids: ["x".repeat(201)] }, { ids: Array.from({ length: 31 }, (_, i) => `m${i}`) }]) {
      expect((await put(body)).status).toBe(400);
    }
  });

  it("stores a deduplicated list, keeps unknown ids and flags them", async () => {
    const res = await (await put({ ids: ["cc/claude-opus-5-6", " cc/claude-opus-5-6", "gone/model"] })).json();
    expect(res.data).toEqual({ pinned: ["cc/claude-opus-5-6", "gone/model"], unavailable: ["gone/model"] });
    const data = await overview.getModelsOverview();
    expect(data.mainSource).toBe("pinned");
    expect(data.main.map((m) => [m.id, Boolean(m.unavailable)])).toEqual([["cc/claude-opus-5-6", false], ["gone/model", true]]);
    await put({ ids: [] });
    expect((await overview.getModelsOverview()).mainSource).toBe("auto");
  });

  it("is admin only", async () => {
    auth.requireAdmin.mockResolvedValue(null);
    expect((await put({ ids: [] })).status).toBe(403);
    expect((await stores.overview.GET(new Request("http://localhost/api/models/overview"))).status).toBe(403);
  });
});

describe("dashboard guard", () => {
  it("answers 403 to a user session on both routes", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/dashboardSession", () => ({
      verifyDashboardAuthToken: async () => true,
      getDashboardAuthSession: async () => ({ role: "user", userId: "u1" }),
    }));
    vi.doMock("@/lib/db/repos/usersRepo.js", () => ({ getUserById: async () => ({ id: "u1", isActive: true, role: "user" }) }));
    const { proxy } = await import("../../src/dashboardGuard.js");
    for (const pathname of ["/api/models/overview", "/api/models/pinned"]) {
      const res = await proxy({
        method: "GET",
        nextUrl: { pathname, searchParams: new URLSearchParams() },
        headers: new Headers(),
        cookies: { get: () => ({ value: "jwt" }) },
        url: `http://localhost${pathname}`,
      });
      expect(res.status).toBe(403);
    }
  });
});

describe("newest model of a family", () => {
  it("goes by the version in the id, because makers redate old aliases", async () => {
    const { autoMain } = await import("../../src/lib/modelCatalog/overview.js");
    const entry = (model, family, releaseDate) => ({ id: `x/${model}`, model, family, releaseDate, provider: "x", kind: "model", connected: true, requests7d: 0 });
    const now = Date.parse("2026-12-22T00:00:00Z");
    const newest = (...entries) => autoMain(entries, now).map((e) => e.model);
    expect(newest(entry("deepseek-v4-flash", "flash", "2026-12-14"), entry("deepseek-v4.1-flash", "flash", "2026-09-10"))).toEqual(["deepseek-v4.1-flash"]);
    expect(newest(entry("claude-opus-5", "opus", "2026-12-21"), entry("claude-opus-5-6", "opus", "2026-12-21"), entry("claude-opus-5-5", "opus", "2026-12-21"))).toEqual(["claude-opus-5-6"]);
    expect(newest(entry("gpt-6-astra", "astra", "2026-12-20"), entry("gpt-6.3-astra", "astra", "2026-12-11"))).toEqual(["gpt-6.3-astra"]);
  });
});
