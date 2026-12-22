// Failed upstream attempts: what is stored, what is stripped, and that the
// overview and the error report count them against the right successes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-22T15:25:00.000Z");
const originalDataDir = process.env.DATA_DIR;
let tempDir; let db; let repo; let overview; let errors;

const names = {
  connections: [
    { id: "c1", provider: "claude", isActive: true },
    { id: "c2", provider: "codex", isActive: true },
    { id: "c3", provider: "codex", isActive: false },
  ],
  provider: (id) => id.toUpperCase(),
  account: (id) => `acc-${id}`,
  key: (hash) => (hash ? "alice" : null),
};

function usage(ms, connectionId = "c1", over = {}) {
  const row = { model: "m1", prompt: 1000, output: 100, cost: 1, ...over };
  db.run(
    `INSERT INTO usageHistory(timestamp, provider, model, connectionId, apiKey, promptTokens, completionTokens, cost, status, tokens, meta)
     VALUES(?, ?, ?, ?, 'sk-1', ?, ?, ?, 'ok', '{"cached_tokens":500}', '{}')`,
    [new Date(ms).toISOString(), connectionId === "c1" ? "claude" : "codex", row.model, connectionId, row.prompt, row.output, row.cost]
  );
}

function failure(ms, connectionId = "c1", status = 429) {
  db.run(
    `INSERT INTO requestErrors(timestamp, provider, model, connectionId, status, message) VALUES(?, ?, 'm1', ?, ?, 'x')`,
    [new Date(ms).toISOString(), connectionId === "c1" ? "claude" : "codex", connectionId, status]
  );
}

const recordingFrom = (ms) => db.run(`INSERT INTO _meta(key, value) VALUES('requestErrorsSince', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [new Date(ms).toISOString()]);

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "request-errors-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  delete globalThis.__requestErrors;
  vi.resetModules();
  db = await (await import("@/lib/db/driver.js")).getAdapter();
  repo = await import("@/lib/db/repos/requestErrorsRepo.js");
  overview = await import("@/lib/overview/index.js");
  errors = await import("@/lib/overview/errors.js");
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
  delete global._dbAdapter;
  delete globalThis.__requestErrors;
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("recordRequestError", () => {
  it("stores the attempt without the raw key and without secrets in the message", async () => {
    repo.recordRequestError({
      provider: "codex", model: "gpt", connectionId: "c2", apiKey: "sk-test-very-secret-key-000", status: 401, durationMs: 12.6,
      message: "Bad key sk-proj-abcdefghijklmnop1234 for joe@example.com, Bearer abcdefghijk123, https://x.y/?key=AIzaSyA1234567890123456",
    });
    await repo.flushRequestErrors();
    const row = db.get("SELECT * FROM requestErrors");
    expect(row).toMatchObject({ provider: "codex", status: 401, durationMs: 13, keyHash: repo.hashApiKey("sk-test-very-secret-key-000") });
    expect(JSON.stringify(row)).not.toMatch(/very-secret|abcdefghijk|joe@|AIzaSy/);
  });

  it("stores the readable part of a JSON error body", () => {
    expect(repo.sanitizeErrorMessage('{"error":{"message":"overloaded for joe@example.com"}}')).toBe("overloaded for [email]");
    expect(repo.sanitizeErrorMessage('{"detail":1}')).toBe('{"detail":1}');
  });

  it("falls back to 502 without a status and drops rows past the retention", async () => {
    failure(Date.now() - 31 * 24 * HOUR);
    repo.recordRequestError({ message: null });
    await repo.flushRequestErrors();
    expect(db.all("SELECT status, provider FROM requestErrors")).toEqual([expect.objectContaining({ status: 502, provider: "unknown" })]);
  });

  it("never throws and caps its buffer", () => {
    for (let i = 0; i < 700; i++) repo.recordRequestError(i % 2 ? undefined : { status: 500 });
    expect(globalThis.__requestErrors.buffer.length).toBe(500);
  });
});

describe("buildErrorReport", () => {
  it("counts only successes from the recorded time and pages the list", () => {
    recordingFrom(NOW - 2 * HOUR);
    for (let i = 0; i < 10; i++) usage(NOW - 10 * HOUR + i * 1000);
    for (let i = 0; i < 30; i++) usage(NOW - HOUR + i * 1000);
    for (let i = 0; i < 30; i++) failure(NOW - HOUR + i * 1000, i < 20 ? "c1" : "c2", i < 20 ? 429 : 503);
    const all = errors.buildErrorReport(db, { period: "24h", page: 2 }, names, NOW);
    expect(all.summary).toMatchObject({ failed: 30, succeeded: 30, errorRate: 0.5 });
    expect(all.summary.byStatus.map((s) => [s.status, s.count])).toEqual([[429, 20], [503, 10]]);
    expect(all.series).toHaveLength(24);
    expect(all.series.reduce((sum, p) => sum + p.count, 0)).toBe(30);
    expect(all.items).toHaveLength(5);
    expect(all.pagination).toEqual({ page: 2, pageSize: 25, totalItems: 30, totalPages: 2 });

    const one = errors.buildErrorReport(db, { period: "7d", provider: "codex", status: 503 }, names, NOW);
    expect(one.summary).toMatchObject({ failed: 10, succeeded: 0, errorRate: 1 });
    expect(one.series).toHaveLength(7);
    expect(one.items[0]).toMatchObject({ providerName: "CODEX", accountName: "acc-c2", label: "Provider unavailable" });
  });
});

describe("buildOverview", () => {
  it("compares with the same stretch of the day before", () => {
    recordingFrom(NOW - 72 * HOUR);
    usage(NOW - 60 * 1000); usage(NOW - 23 * HOUR, "c1", { model: "m2", cost: 5 });
    usage(NOW - 25 * HOUR); usage(NOW - 24 * HOUR + 30 * 60 * 1000 - HOUR);
    usage(NOW - 23.8 * HOUR + 1); // 15:37 yesterday: after "now" on the day before, before the first slot of today
    failure(NOW - 60 * 1000); failure(NOW - 26 * HOUR);
    const o = overview.buildOverview(db, names, { nowMs: NOW });
    expect(o.totals).toMatchObject({ requests: 2, cost: 6, failed: 1, cacheHitRate: 0.5 });
    expect(o.totals.errorRate).toBeCloseTo(1 / 3);
    expect(o.previous).toMatchObject({ requests: 2, failed: 1 });
    expect(o.series).toHaveLength(24);
    expect(o.series.reduce((sum, p) => sum + p.requests, 0)).toBe(2);
    expect(o.topModels[0]).toMatchObject({ model: "m2", cost: 5 });
    expect(o.topKeys).toEqual([{ name: "alice", requests: 2, tokens: 2200, cost: 6 }]);
  });

  it("gives no error rate for a time that was not recorded", () => {
    recordingFrom(NOW - HOUR);
    usage(NOW - 30 * HOUR);
    const o = overview.buildOverview(db, names, { nowMs: NOW });
    expect(o.previous.failed).toBeNull();
    expect(o.previous.errorRate).toBeNull();
  });

  it("shows an account outside its usage hours as scheduled, not as idle or failing", () => {
    const usageSchedule = {
      enabled: true, timezone: "Europe/Berlin", windows: [{ days: [5, 6, 7], start: "00:00", end: "24:00" }], reserve: { enabled: false, percent: 60 }, exception: null,
    };
    const o = overview.buildOverview(db, { ...names, connections: [{ id: "c1", provider: "claude", isActive: true, usageSchedule }] }, { nowMs: NOW });
    expect(o.accounts[0]).toMatchObject({ state: "scheduled", scheduleLabel: "Opens Fri 00:00" });
    expect(o.attention).toEqual([]);
  });

  it("reports failing accounts once per provider and ignores switched-off ones", () => {
    recordingFrom(NOW - 72 * HOUR);
    for (let i = 0; i < 4; i++) { failure(NOW - 60 * 1000 - i, "c2", 401); failure(NOW - 60 * 1000 - i, "c3"); }
    for (let i = 0; i < 50; i++) usage(NOW - 60 * 1000 - i);
    failure(NOW - 60 * 1000, "c1");
    const o = overview.buildOverview(db, names, { nowMs: NOW, disk: { usedRatio: 0.95, freeBytes: 1e10 } });
    expect(Object.fromEntries(o.accounts.map((a) => [a.connectionId, a.state]))).toEqual({ c1: "ok", c2: "failing", c3: "off" });
    expect(o.attention.map((a) => [a.id, a.severity])).toEqual([["account:codex", "danger"], ["disk", "warning"]]);
    expect(o.attention[0].title).toBe("CODEX needs a new sign-in");
  });
});
