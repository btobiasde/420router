import { describe, it, expect, vi, beforeEach } from "vitest";

// Spending a reset is irreversible, and accounts hold several different grants.
// The route must never pick one on the caller's behalf.

const mocks = vi.hoisted(() => ({
  getProviderConnectionById: vi.fn(),
  consumeClaudeResetGrant: vi.fn(),
  refreshAndUpdateCredentials: vi.fn(),
}));

vi.mock("open-sse/index.js", () => ({}));
vi.mock("@/lib/localDb", () => ({ getProviderConnectionById: mocks.getProviderConnectionById }));
vi.mock("open-sse/services/usage.js", () => ({ consumeClaudeResetGrant: mocks.consumeClaudeResetGrant }));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: async () => ({}) }));
vi.mock("../../src/app/api/usage/[connectionId]/route.js", () => ({ refreshAndUpdateCredentials: mocks.refreshAndUpdateCredentials }));

const { POST } = await import("../../src/app/api/usage/[connectionId]/claude-reset/route.js");

const call = (body) => POST(
  { json: async () => body },
  { params: Promise.resolve({ connectionId: "c1" }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getProviderConnectionById.mockResolvedValue({ id: "c1", provider: "claude", authType: "oauth", accessToken: "t" });
  mocks.refreshAndUpdateCredentials.mockImplementation(async (connection) => ({ connection }));
  mocks.consumeClaudeResetGrant.mockResolvedValue({ ok: true, status: 200, result: "reset", resetsLeft: 0 });
});

describe("POST /api/usage/[id]/claude-reset", () => {
  it("rejects a request without grantId and spends nothing", async () => {
    for (const body of [{}, { grantId: "" }, { grantId: "   " }, { grantId: 12 }]) {
      const res = await call(body);
      expect(res.status).toBe(400);
    }
    expect(mocks.consumeClaudeResetGrant).not.toHaveBeenCalled();
  });

  it("spends exactly the grant the caller chose", async () => {
    const res = await call({ grantId: "launch-2610-fable-6mo" });
    expect(res.status).toBe(200);
    expect(mocks.consumeClaudeResetGrant).toHaveBeenCalledWith("t", "launch-2610-fable-6mo", expect.any(Object));
  });

  it("refuses non-Claude connections", async () => {
    mocks.getProviderConnectionById.mockResolvedValue({ id: "c1", provider: "codex", authType: "oauth" });
    const res = await call({ grantId: "x" });
    expect(res.status).toBe(400);
    expect(mocks.consumeClaudeResetGrant).not.toHaveBeenCalled();
  });
});
