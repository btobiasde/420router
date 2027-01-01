import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("@/lib/auth/currentUser", () => ({ readSession: async () => ({ role: "admin" }) }));

const originalDataDir = process.env.DATA_DIR;
let cleanup = () => {};

async function setup() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-max-agents-"));
  cleanup = () => { try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows keeps the sqlite file locked */ } };
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  vi.doMock("next/server", () => ({
    NextResponse: {
      json(body, init = {}) {
        return new Response(JSON.stringify(body), {
          status: init.status || 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  }));
  const { POST } = await import("@/app/api/providers/route.js");
  const { getProviderConnections } = await import("@/models/index.js");
  return { POST, getProviderConnections };
}

function postRequest(body) {
  return new Request("https://9router.local/api/providers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "openrouter", apiKey: "sk-test", ...body }),
  });
}

describe("POST /api/providers maxAgents", () => {
  afterEach(() => {
    vi.doUnmock("next/server");
    vi.resetModules();
    vi.clearAllMocks();
    cleanup();
    cleanup = () => {};
    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;
  });

  it("stores a positive integer maxAgents with the new connection", async () => {
    const { POST, getProviderConnections } = await setup();
    const res = await POST(postRequest({ name: "Plan 5", providerSpecificData: { maxAgents: 5 } }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.connection.providerSpecificData.maxAgents).toBe(5);
    const stored = (await getProviderConnections()).find((c) => c.name === "Plan 5");
    expect(stored.providerSpecificData.maxAgents).toBe(5);
  });

  it("accepts numeric strings and rounds down fractions like the PUT route", async () => {
    const { POST, getProviderConnections } = await setup();
    await POST(postRequest({ name: "String", providerSpecificData: { maxAgents: "4" } }));
    await POST(postRequest({ name: "Fraction", providerSpecificData: { maxAgents: 3.9 } }));
    const stored = await getProviderConnections();
    expect(stored.find((c) => c.name === "String").providerSpecificData.maxAgents).toBe(4);
    expect(stored.find((c) => c.name === "Fraction").providerSpecificData.maxAgents).toBe(3);
  });

  it("stores null for zero, negative and non-numeric values", async () => {
    const { POST, getProviderConnections } = await setup();
    await POST(postRequest({ name: "Zero", providerSpecificData: { maxAgents: 0 } }));
    await POST(postRequest({ name: "Negative", providerSpecificData: { maxAgents: -2 } }));
    await POST(postRequest({ name: "Garbage", providerSpecificData: { maxAgents: "abc" } }));
    await POST(postRequest({ name: "Empty", providerSpecificData: { maxAgents: "" } }));
    await POST(postRequest({ name: "Null", providerSpecificData: { maxAgents: null } }));
    const stored = await getProviderConnections();
    for (const name of ["Zero", "Negative", "Garbage", "Empty", "Null"]) {
      expect(stored.find((c) => c.name === name).providerSpecificData.maxAgents).toBeNull();
    }
  });

  it("leaves maxAgents unset when the request does not send it", async () => {
    const { POST, getProviderConnections } = await setup();
    await POST(postRequest({ name: "No field" }));
    const stored = (await getProviderConnections()).find((c) => c.name === "No field");
    expect(stored.providerSpecificData?.maxAgents).toBeUndefined();
  });

  it("stores maxAgents for OpenAI compatible nodes too", async () => {
    const { POST, getProviderConnections } = await setup();
    const { createProviderNode } = await import("@/models/index.js");
    const node = await createProviderNode({
      id: "openai-compatible-max-agents",
      type: "openai-compatible",
      name: "Node",
      prefix: "nd",
      apiType: "chat",
      baseUrl: "https://example.com/v1",
    });
    const res = await POST(postRequest({ provider: node.id, name: "Node key", providerSpecificData: { maxAgents: 8 } }));
    expect(res.status).toBe(201);
    const stored = (await getProviderConnections()).find((c) => c.name === "Node key");
    expect(stored.providerSpecificData.maxAgents).toBe(8);
    expect(stored.providerSpecificData.prefix).toBe(node.prefix);
  });
});
