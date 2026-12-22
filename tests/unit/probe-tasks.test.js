// Admin-managed probe tasks on a real SQLite file: migration seed, validation,
// scheduling and claim, the engine path, delete and route auth.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  execute: vi.fn(),
  markAccountUnavailable: vi.fn(),
  recordRequestError: vi.fn(),
}));

vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", async (original) => ({ ...(await original()), recordRequestError: mocks.recordRequestError }));
vi.mock("open-sse/executors/index.js", async (original) => ({
  ...(await original()),
  getExecutor: () => ({ execute: mocks.execute, noAuth: false, refreshCredentials: async () => null }),
}));

const NODE = "openai-compatible-chat-os";
const fetchMock = vi.fn();
let tempDir;
const originalDataDir = process.env.DATA_DIR;

async function db() {
  const { getAdapter } = await import("@/lib/db/driver.js");
  return getAdapter();
}

async function addConnection(id, over = {}) {
  const { provider = NODE, isActive = 1, ...data } = over;
  (await db()).run(
    `INSERT INTO providerConnections(id, provider, authType, name, priority, isActive, data, createdAt, updatedAt) VALUES(?, ?, 'apikey', ?, 1, ?, ?, 'x', 'x')`,
    [id, provider, id, isActive, JSON.stringify({ apiKey: `sk-${id}`, defaultModel: "m1", providerSpecificData: { baseUrl: "https://openscale.so/v1" }, ...data })],
  );
}

const claudeAccount = (id) => addConnection(id, { provider: "claude", apiKey: `sk-ant-${id}`, defaultModel: "claude-sonnet-5", providerSpecificData: {} });

async function addProbe(id, connectionId, taskId = null) {
  (await db()).run(
    `INSERT INTO probes(id, timestamp, connectionId, model, promptVersion, ok, tps, taskId) VALUES(?, ?, ?, 'm1', 2, 1, 30, ?)`,
    [id, new Date().toISOString(), connectionId, taskId],
  );
}

const service = () => import("@/lib/probes/service.js");
const runner = () => import("@/lib/probes/runner.js");
const taskStore = async () => (await import("@/lib/probes/tasks.js")).createTaskStore(await db());

async function makeTask(over = {}) {
  return (await service()).createTask({ name: "Speed", provider: NODE, intervalSec: 60, ...over });
}

function sse(...chunks) {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const answer = () => sse(
  { id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "Hello" } }] },
  { id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 80, total_tokens: 85 } },
);

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-probe-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  delete global.__probeTaskRunner;
  delete global.__probeStore;
  delete global.__probeWindow;
  delete global._agentSlots;
  vi.resetModules();
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({ role: "admin" });
  fetchMock.mockImplementation(async () => answer());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise((resolve) => setTimeout(resolve, 20));
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("migration 011", () => {
  async function oldDatabase() {
    const d = await db();
    d.exec("DROP TABLE probeTasks");
    d.exec("DROP INDEX idx_probes_task_ts");
    d.exec("ALTER TABLE probes DROP COLUMN taskId");
    d.run(`DELETE FROM _meta WHERE key = 'probeTasksSeeded'`);
    d.run(`INSERT INTO providerNodes(id, type, name, data, createdAt, updatedAt) VALUES(?, 'openai-compatible', 'OpenScale EU', '{}', 'x', 'x')`, [NODE]);
    await addConnection("a");
    await addConnection("subq", { provider: "openai-compatible-chat-subq", providerSpecificData: { baseUrl: "https://subq.ai/v1" } });
    for (const [id, conn] of [["p1", "a"], ["p2", "a"], ["p3", "subq"]]) {
      d.run(`INSERT INTO probes(id, timestamp, connectionId, model, promptVersion) VALUES(?, ?, ?, 'm1', 2)`, [id, new Date().toISOString(), conn]);
    }
    return d;
  }

  it("seeds one task per OpenScale provider, assigns its history and runs only once", async () => {
    const d = await oldDatabase();
    const migration = (await import("@/lib/db/migrations/011-probe-tasks.js")).default;
    migration.up(d);
    migration.up(d);

    const tasks = d.all("SELECT * FROM probeTasks");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ name: "OpenScale EU", provider: NODE, connectionId: null, model: null, enabled: 1, maxTokens: 300, intervalSec: 60, timeoutSec: 45, revision: 2 });
    const assigned = d.all("SELECT id, taskId FROM probes ORDER BY id").map((r) => r.taskId);
    expect(assigned).toEqual([tasks[0].id, tasks[0].id, null]);

    d.run("DELETE FROM probeTasks");
    migration.up(d);
    expect(d.all("SELECT * FROM probeTasks")).toHaveLength(0);

    const { getProbes } = await import("@/lib/probes/index.js");
    await expect(getProbes()).resolves.toMatchObject({ accounts: [], tasks: [] });
  });

  it("upgrades a version 10 database on boot", async () => {
    const d = await oldDatabase();
    d.run(`UPDATE _meta SET value = '10' WHERE key = 'schemaVersion'`);
    global._dbAdapter.instance.close?.();
    delete global._dbAdapter;
    vi.resetModules();
    const next = await db();
    expect(next.all("SELECT id FROM probeTasks")).toHaveLength(1);
    expect(next.get("SELECT COUNT(taskId) c FROM probes").c).toBe(2);
  });

  it("creates no task on a fresh installation", async () => {
    expect((await db()).all("SELECT * FROM probeTasks")).toHaveLength(0);
  });
});

describe("tasks", () => {
  it("validates input and unknown ids", async () => {
    await addConnection("a");
    const { createTask, updateTask, runTaskNow } = await service();
    const base = { name: "n", provider: NODE };
    for (const bad of [{ name: "" }, { intervalSec: 59 }, { maxTokens: 2001 }, { timeoutSec: 1.5 }, { prompt: "x".repeat(4001) }, { provider: "nope" }, { connectionId: "zz" }, { enabled: "yes" }]) {
      await expect(createTask({ ...base, ...bad })).rejects.toMatchObject({ status: 400 });
    }
    await expect(updateTask("missing", { name: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(runTaskNow("missing")).rejects.toMatchObject({ status: 404 });
  });

  it("bumps the revision only when speeds stop being comparable and charts that revision", async () => {
    await addConnection("a");
    const task = await makeTask();
    const { updateTask, runTaskNow } = await service();
    const { getProbes } = await import("@/lib/probes/index.js");
    await runTaskNow(task.id);
    await updateTask(task.id, { name: "Renamed", intervalSec: 120, enabled: false });
    let data = await getProbes();
    expect(data.accounts[0]).toMatchObject({ taskId: task.id, taskName: "Renamed", connectionId: "a" });
    expect(data.recent[0]).toMatchObject({ taskId: task.id, taskName: "Renamed" });

    await updateTask(task.id, { prompt: "Other prompt" });
    expect((await taskStore()).get(task.id).revision).toBe(2);
    data = await getProbes();
    expect(data.accounts).toEqual([]);
    expect(data.tasks[0]).toMatchObject({ prompt: "Other prompt", nextRunAt: null, running: false, accountCount: 1, problem: null });
  });

  it("deletes a task with its rows and keeps the others", async () => {
    await addConnection("a");
    const task = await makeTask();
    await addProbe("mine", "a", task.id);
    await addProbe("legacy", "a");
    await (await service()).deleteTask(task.id);
    expect((await db()).all("SELECT id FROM probes").map((r) => r.id)).toEqual(["legacy"]);
    expect((await taskStore()).list()).toEqual([]);
  });

  it("reports a vanished account as problem and probes nothing", async () => {
    await addConnection("a");
    await addConnection("b");
    const task = await makeTask({ connectionId: "b" });
    (await db()).run("DELETE FROM providerConnections WHERE id = 'b'");
    const { getProbes } = await import("@/lib/probes/index.js");
    expect((await getProbes()).tasks[0].problem).toBe("The selected account no longer exists");
    expect(await (await service()).runTaskNow(task.id)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("offers providers, accounts and models without secrets", async () => {
    await addConnection("a");
    const options = await (await service()).getTaskOptions();
    expect(options.providers[0]).toMatchObject({ id: NODE, accounts: [{ id: "a", name: "a", active: true }], defaultModel: "m1" });
    expect(options.limits.maxTasks).toBe(50);
    expect(JSON.stringify(options)).not.toContain("sk-a");
  });
});

describe("scheduling", () => {
  it("lets only one of two stores claim a due task", async () => {
    await addConnection("a");
    const { id } = await makeTask();
    const first = await taskStore();
    const { DatabaseSync } = await import("node:sqlite");
    const other = new DatabaseSync(path.join(tempDir, "db", "data.sqlite"));
    const second = (await import("@/lib/probes/tasks.js")).createTaskStore({
      run: (sql, params = []) => other.prepare(sql).run(...params),
    });
    const later = "2999-01-01T00:00:00.000Z";
    expect(first.claim(id, null, "2026-12-22T10:00:00.000Z", "2026-12-22T10:01:00.000Z")).toBe(true);
    expect(second.claim(id, null, "2026-12-22T10:00:00.000Z", later)).toBe(false);
    // Due again while the first run still holds the lease.
    expect(second.claim(id, "2026-12-22T10:00:00.000Z", "2026-12-22T10:00:30.000Z", later)).toBe(false);
    expect(second.claim(id, "2026-12-22T10:00:00.000Z", "2026-12-22T10:02:00.000Z", later)).toBe(true);
    other.close();
  });

  it("starts due tasks once and skips paused ones and ones already running", async () => {
    await addConnection("a");
    const task = await makeTask();
    await makeTask({ name: "paused", enabled: false });
    let release;
    fetchMock.mockImplementation(() => new Promise((resolve) => { release = () => resolve(answer()); }));
    const { tickProbes } = await runner();
    const runs = await tickProbes();
    expect(runs).toHaveLength(1);
    expect(await tickProbes(Date.now() + 120_000)).toHaveLength(0);
    await expect((await service()).runTaskNow(task.id)).rejects.toMatchObject({ status: 409 });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release();
    const [rows] = await Promise.all(runs);
    expect(rows[0]).toMatchObject({ ok: true, taskId: task.id, connectionId: "a", model: "m1", promptVersion: 1, outputTokens: 80 });
    expect(await tickProbes()).toHaveLength(0);
    expect(await tickProbes(Date.now() + 61_000)).toHaveLength(1);
  });

  it("stores busy without a request when the agent limit is full", async () => {
    await addConnection("a");
    const task = await makeTask();
    const { updateSettings } = await import("@/lib/localDb");
    await updateSettings({ agentLimits: { [NODE]: { max: 1 } } });
    const { acquireAgentSlot, getAgentSlotStatus } = await import("@/sse/services/agentSlots.js");
    const held = await acquireAgentSlot({ providerId: NODE, modelId: "m1" });
    const [busy] = await (await service()).runTaskNow(task.id);
    expect(busy).toMatchObject({ ok: false, status: "busy" });
    expect(fetchMock).not.toHaveBeenCalled();
    held.release();
    const [ok] = await (await service()).runTaskNow(task.id);
    expect(ok.status).toBe("ok");
    expect(getAgentSlotStatus(NODE).inFlight.total).toBe(0);
  });
});

describe("engine path", () => {
  async function claudeTask(over = {}) {
    await claudeAccount("c1");
    await claudeAccount("c2");
    return makeTask({ provider: "claude", connectionId: "c2", model: "claude-sonnet-5", ...over });
  }

  it("pins the account, sends only the prompt and is recorded as client tool probe", async () => {
    const task = await claudeTask();
    const { updateSettings } = await import("@/lib/localDb");
    await updateSettings({ customPromptEnabled: true, customPrompt: "INJECTED", cavemanEnabled: true, ponytailEnabled: true });
    mocks.execute.mockResolvedValue({
      response: sse(
        { type: "message_start", message: { id: "m", model: "claude-sonnet-5", usage: { input_tokens: 5, output_tokens: 1 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 90 } },
        { type: "message_stop" },
      ),
      url: "u", headers: {}, transformedBody: {},
    });
    const rows = await (await service()).runTaskNow(task.id);
    expect(rows[0]).toMatchObject({ status: "ok", connectionId: "c2", outputTokens: 90 });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    const sent = mocks.execute.mock.calls[0][0];
    expect(sent.credentials.connectionId).toBe("c2");
    expect(sent.clientTool).toBe("probe");
    expect(JSON.stringify(sent.body)).toContain("container shipping");
    expect(JSON.stringify(sent.body)).not.toContain("INJECTED");
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      const row = (await db()).get("SELECT connectionId, meta FROM usageHistory");
      expect(row.connectionId).toBe("c2");
      expect(JSON.parse(row.meta).clientTool).toBe("probe");
    });
  });

  it("does not fall back, lock the account or record an error when it fails", async () => {
    const task = await claudeTask();
    mocks.execute.mockResolvedValue({
      response: new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 }),
      url: "u", headers: {}, transformedBody: {},
    });
    const before = (await db()).all("SELECT id, data, isActive FROM providerConnections ORDER BY id");
    const rows = await (await service()).runTaskNow(task.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ok: false, status: "error", connectionId: "c2" });
    expect(rows[0].error).toContain("invalid x-api-key");
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.recordRequestError).not.toHaveBeenCalled();
    expect((await db()).all("SELECT id, data, isActive FROM providerConnections ORDER BY id")).toEqual(before);
  });

  it("does not switch accounts when the pinned one is locked", async () => {
    const task = await claudeTask();
    const { updateProviderConnection } = await import("@/lib/localDb");
    await updateProviderConnection("c2", { "modelLock_claude-sonnet-5": "2999-01-01T00:00:00.000Z" });
    const rows = await (await service()).runTaskNow(task.id);
    expect(rows[0]).toMatchObject({ status: "busy", connectionId: "c2" });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});

describe("routes", () => {
  const request = (body) => new Request("http://localhost/api/probes", { method: "POST", body: JSON.stringify(body) });
  const context = { params: Promise.resolve({ id: "x" }) };

  it("refuses non-admins everywhere", async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const tasks = await import("@/app/api/probes/tasks/route.js");
    const one = await import("@/app/api/probes/tasks/[id]/route.js");
    const options = await import("@/app/api/probes/tasks/options/route.js");
    const list = await import("@/app/api/probes/route.js");
    const run = await import("@/app/api/probes/run/route.js");
    const responses = [
      await tasks.POST(request({})), await one.PUT(request({}), context), await one.DELETE(request({}), context),
      await options.GET(), await list.GET(request({}).clone()), await run.POST(request({})), await run.GET(),
    ];
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403, 403]);
  });

  it("answers 201, 400 and 404 in the agreed shape", async () => {
    await addConnection("a");
    const tasks = await import("@/app/api/probes/tasks/route.js");
    const one = await import("@/app/api/probes/tasks/[id]/route.js");
    const created = await tasks.POST(request({ name: "n", provider: NODE }));
    expect(created.status).toBe(201);
    expect((await created.json()).data.task).toMatchObject({ name: "n", providerName: NODE, accountCount: 1 });
    const invalid = await tasks.POST(request({ name: "n" }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ success: false, data: null, message: "Provider is required" });
    expect((await one.DELETE(request({}), context)).status).toBe(404);
  });
});
