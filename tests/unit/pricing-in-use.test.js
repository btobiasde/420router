// The pricing page needs the models with traffic and the rates that really apply.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const original = process.env.DATA_DIR;
let dir; let db; let route;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pricing-use-"));
  process.env.DATA_DIR = dir;
  delete global._dbAdapter;
  vi.resetModules();
  db = await (await import("@/lib/db/driver.js")).getAdapter();
  route = await import("@/app/api/pricing/route.js");
  for (const [provider, model, n] of [["claude", "claude-opus-4-6", 3], ["nobody", "no-such-model-x", 1]]) {
    for (let i = 0; i < n; i++) {
      db.run("INSERT INTO usageHistory(timestamp, provider, model, promptTokens, completionTokens, cost, status, tokens, meta) VALUES(?, ?, ?, 1, 1, 0, 'ok', '{}', '{}')", [new Date(Date.now() - i * 1000).toISOString(), provider, model]);
    }
  }
});
afterAll(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch { /* already closed */ }
  delete global._dbAdapter;
  fs.rmSync(dir, { recursive: true, force: true });
  if (original === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = original;
});

describe("GET /api/pricing", () => {
  it("lists models in use with their effective rates", async () => {
    const data = await (await route.GET(new Request("http://x/api/pricing?overrides=1"))).json();
    expect(data.inUse[0]).toMatchObject({ provider: "claude", model: "claude-opus-4-6", requests: 3, rates: { input: 5, output: 25 } });
    expect(data.inUse[1]).toMatchObject({ provider: "nobody", rates: null });
    expect(data.overrides).toEqual({});
  });

  it("keeps the plain response unchanged", async () => {
    const data = await (await route.GET(new Request("http://x/api/pricing"))).json();
    expect(data).not.toHaveProperty("inUse");
    expect(Object.keys(data).length).toBeGreaterThan(0);
  });
});
