// What is left of the free allowance, per source.
import fs from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "9router-freelimits-"));
  process.env.DATA_DIR = dir;
  return { dir, connections: [], fetch: null, admin: true };
});
mocks.fetch = vi.fn();
vi.mock("@/lib/localDb", () => ({ getProviderConnections: async () => mocks.connections }));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: async () => ({}) }));
vi.mock("open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: mocks.fetch }));
vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: async () => mocks.admin }));

const { getFreeLimits, mergeAccounts, resetFreeLimits } = await import("../../src/lib/modelCatalog/freeLimits.js");
const { GET } = await import("../../src/app/api/models/free/limits/route.js");
const { getAdapter } = await import("../../src/lib/db/driver.js");
const { flushRequestErrors, recordRequestError } = await import("../../src/lib/db/repos/requestErrorsRepo.js");

const quota = (used, limit, owner) => ({ ok: true, status: 200, json: async () => ({ data: { creator_user_id: owner, free_model_daily_requests: { used, limit, remaining: limit - used } } }) });
let answers;

beforeEach(async () => {
  resetFreeLimits();
  mocks.admin = true;
  mocks.connections = [{ id: "a", name: "A", apiKey: "sk-a" }, { id: "b", name: "B", apiKey: "sk-b" }, { id: "c", name: "C", apiKey: "sk-c" }];
  answers = { "sk-a": quota(10, 50, "u1"), "sk-b": quota(50, 50, "u2"), "sk-c": quota(0, 1000, "u3") };
  mocks.fetch.mockReset().mockImplementation(async (_url, { headers }) => {
    const answer = answers[headers.Authorization.slice(7)];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const db = await getAdapter();
  db.run("DELETE FROM usageHistory"); db.run("DELETE FROM requestErrors");
});
afterAll(async () => {
  (await getAdapter()).close?.();
  fs.rmSync(mocks.dir, { recursive: true, force: true });
});

const used = async (model, at, provider = "opencode") => (await getAdapter()).run(
  "INSERT INTO usageHistory(timestamp, provider, model, promptTokens, completionTokens, cost, status) VALUES(?, ?, ?, 1, 1, 0, 'ok')", [at, provider, model]);
const refuse = async (model, message = "Free usage limit reached.") => { recordRequestError({ provider: "opencode", model, status: 429, message }); await flushRequestErrors(); };

describe("OpenRouter", () => {
  it("adds up the accounts, the emptiest first, and resets at midnight UTC", async () => {
    const { openrouter } = (await getFreeLimits()).sources;
    expect(openrouter).toMatchObject({ limit: 1100, used: 60, remaining: 1040, known: true });
    expect(openrouter.accounts.map((a) => a.name)).toEqual(["B", "A", "C"]);
    expect(openrouter.resetsAt).toMatch(/T00:00:00\.000Z$/);
    expect(Date.parse(openrouter.resetsAt)).toBeGreaterThan(Date.now());
  });

  it("counts two keys of one account once", () => {
    const read = (name, owner) => ({ name, owner, limit: 50, used: 5, remaining: 45 });
    expect(mergeAccounts([read("A", "u1"), read("B", "u1"), read("C", null), read("D", null)]).map((a) => a.name)).toEqual(["A, B", "C", "D"]);
  });

  it("leaves accounts out of the sum that cannot be read, and never returns a key or owner", async () => {
    answers["sk-a"] = { ok: false, status: 401 };
    answers["sk-b"] = new Error("connect sk-b failed");
    const { openrouter } = (await getFreeLimits()).sources;
    expect(openrouter).toMatchObject({ limit: 1000, remaining: 1000 });
    expect(openrouter.accounts.at(-1).error).toBeTruthy();
    expect(JSON.stringify(openrouter)).not.toMatch(/sk-|u3/);
  });

  it("says so when no account answers, and is absent without accounts", async () => {
    for (const key of Object.keys(answers)) answers[key] = new Error("down");
    expect((await getFreeLimits()).sources.openrouter.known).toBe(false);
    resetFreeLimits();
    mocks.connections = [];
    expect((await getFreeLimits()).sources.openrouter).toBeUndefined();
  });

  it("asks at most every two minutes unless forced", async () => {
    await Promise.all([getFreeLimits(), getFreeLimits()]);
    await getFreeLimits();
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    await getFreeLimits({ force: true });
    expect(mocks.fetch).toHaveBeenCalledTimes(6);
  });
});

describe("OpenCode", () => {
  it("reports a refusal until the model answers again", async () => {
    await refuse("ember");
    expect((await getFreeLimits()).sources.opencode.refusedAt.ember).toBeTruthy();
    await used("ember", new Date(Date.now() + 1000).toISOString());
    expect((await getFreeLimits({ force: true })).sources.opencode.refusedAt).toEqual({});
  });

  it("ignores other errors", async () => {
    await refuse("ember", "Service overloaded");
    expect((await getFreeLimits()).sources.opencode.refusedAt).toEqual({});
  });
});

it("counts the requests of today per model", async () => {
  await used("ember", new Date().toISOString());
  await used("ember", new Date().toISOString());
  await used("ember", new Date(Date.now() - 2 * 86400000).toISOString());
  expect((await getFreeLimits()).requestsToday).toEqual({ "opencode|ember": 2 });
});

it("answers only admins", async () => {
  mocks.admin = false;
  expect((await GET(new Request("http://x/api/models/free/limits"))).status).toBe(403);
  mocks.admin = true;
  expect((await (await GET(new Request("http://x/api/models/free/limits"))).json()).data.sources["opencode-go"]).toEqual({ kind: "plan" });
});
