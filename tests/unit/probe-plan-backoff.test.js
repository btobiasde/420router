// Automatic probes pause an account whose plan has ended. Real SQLite file,
// mocked fetch, only Date is faked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const NODE = "openai-compatible-chat-os";
const START = Date.parse("2026-12-26T10:00:00.000Z");
const MINUTE = 60 * 1000;
const PLAN_ENDED = "Your plan has ended, so this plan key no longer works.";

const fetchMock = vi.fn();
let replies;
let tempDir;
const originalDataDir = process.env.DATA_DIR;

const db = async () => (await import("@/lib/db/driver.js")).getAdapter();
const service = () => import("@/lib/probes/service.js");

async function addConnection(id) {
  (await db()).run(
    `INSERT INTO providerConnections(id, provider, authType, name, priority, isActive, data, createdAt, updatedAt) VALUES(?, ?, 'apikey', ?, 1, 1, ?, 'x', 'x')`,
    [id, NODE, id, JSON.stringify({ apiKey: `sk-${id}`, defaultModel: "m1", providerSpecificData: { baseUrl: "https://openscale.so/v1" } })],
  );
}

const failure = (status, message) => () => new Response(JSON.stringify({ error: { message } }), { status });
const planEnded = failure(403, PLAN_ENDED);
const answer = () => new Response(
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "Hello" } }], usage: { completion_tokens: 80 } })}\n\ndata: [DONE]\n\n`,
  { status: 200 },
);

const keyOf = (options) => options.headers.Authorization.replace("Bearer ", "");
const requestedKeys = () => fetchMock.mock.calls.map(([, options]) => keyOf(options)).sort();

async function setup() {
  await addConnection("a");
  await addConnection("b");
  return (await service()).createTask({ name: "Speed", provider: NODE, intervalSec: 60 });
}

// One timer tick at START + offset; returns the ids of the accounts it stored.
async function tick(offsetMs) {
  vi.setSystemTime(START + offsetMs);
  fetchMock.mockClear();
  const { tickProbes } = await import("@/lib/probes/runner.js");
  const rows = (await Promise.all(await tickProbes())).flat();
  return rows.map((r) => r.connectionId).sort();
}

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-backoff-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  delete global.__probeTaskRunner;
  delete global.__probePlanBackoff;
  delete global.__probeStore;
  delete global._agentSlots;
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  replies = { "sk-a": planEnded, "sk-b": answer };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url, options) => replies[keyOf(options)]());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("plan ended backoff", () => {
  it("pauses only the affected account, without request or row, for 15 minutes", async () => {
    await setup();
    expect(await tick(0)).toEqual(["a", "b"]);
    expect(await tick(MINUTE)).toEqual(["b"]);
    expect(requestedKeys()).toEqual(["sk-b"]);
    expect(await tick(15 * MINUTE - 1)).toEqual(["b"]);
    expect((await db()).get("SELECT COUNT(*) c FROM probes WHERE connectionId = 'a'").c).toBe(1);

    expect(await tick(16 * MINUTE)).toEqual(["a", "b"]);
    // Still ended: the next window starts.
    expect(await tick(17 * MINUTE)).toEqual(["b"]);
  });

  it("holds the pause for every task of the account", async () => {
    await setup();
    await tick(0);
    await (await service()).createTask({ name: "Second", provider: NODE, connectionId: "a", intervalSec: 60 });
    expect(await tick(MINUTE)).toEqual(["b"]);
    expect(requestedKeys()).toEqual(["sk-b"]);
  });

  it.each([
    ["403 with another message", failure(403, "Forbidden")],
    ["the message with another status", failure(401, PLAN_ENDED)],
    ["a server error", failure(500, "boom")],
  ])("keeps probing after %s", async (_label, reply) => {
    replies["sk-a"] = reply;
    await setup();
    expect(await tick(0)).toEqual(["a", "b"]);
    expect(await tick(MINUTE)).toEqual(["a", "b"]);
  });

  it("lets manual runs probe a paused account", async () => {
    const task = await setup();
    await tick(0);
    const { runTaskNow, runEnabledTasks } = await service();
    expect((await runTaskNow(task.id)).map((r) => r.connectionId).sort()).toEqual(["a", "b"]);
    expect((await runEnabledTasks()).map((r) => r.connectionId).sort()).toEqual(["a", "b"]);
    expect(await tick(MINUTE)).toEqual(["b"]);
  });

  it("resumes after a successful manual probe", async () => {
    const task = await setup();
    await tick(0);
    replies["sk-a"] = answer;
    await (await service()).runTaskNow(task.id);
    expect(await tick(MINUTE)).toEqual(["a", "b"]);
  });

  it("resumes when the key changes, not on other edits", async () => {
    await setup();
    await tick(0);
    const { updateProviderConnection } = await import("@/lib/localDb");
    await updateProviderConnection("a", { name: "renamed" });
    expect(await tick(MINUTE)).toEqual(["b"]);

    replies["sk-new"] = answer;
    await updateProviderConnection("a", { apiKey: "sk-new" });
    expect(await tick(2 * MINUTE)).toEqual(["a", "b"]);
    expect(requestedKeys()).toEqual(["sk-b", "sk-new"]);
  });

  it("keeps no key in its state", async () => {
    await setup();
    await tick(0);
    expect(global.__probePlanBackoff.accounts.size).toBe(1);
    expect(JSON.stringify([...global.__probePlanBackoff.accounts])).not.toContain("sk-a");
  });
});
