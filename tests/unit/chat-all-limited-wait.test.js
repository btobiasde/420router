// Every account limited at once (01:54 on 2026-11-22): a prepaid key's
// per-minute limit frees in seconds, the Max accounts are out for 30 min.
// The router must wait for the key instead of failing, and when nothing frees
// soon it must answer 429 with an exact retry-after, never a 503.
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  handleChatCore: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false }),
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getProviderNodes: async () => [],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: true })),
  clearAccountError: vi.fn(),
  extractApiKey: () => null,
  isValidApiKey: async () => true,
  accessLimitResponse: async () => null,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.handleChatCore }));

const { handleChat } = await import("../../src/sse/handlers/chat.js");

const post = () => new Request("http://localhost/v1/messages", {
  method: "POST",
  headers: { "Content-Type": "application/json", "anthropic-version": "2023-06-01" },
  body: JSON.stringify({ model: "cc/claude-fable-5-2", max_tokens: 16, messages: [{ role: "user", content: "hi" }] }),
});

const ok = () => ({ success: true, response: new Response("ok", { status: 200 }) });
const limited = (ms) => ({ allRateLimited: true, retryAfter: new Date(Date.now() + ms).toISOString(), retryAfterHuman: `reset after ${Math.ceil(ms / 1000)}s`, lastError: "[429] rate limit" });
const key = { connectionId: "key-1", connectionName: "Steffen", authType: "apikey", apiKey: "sk-ant-api03-x" };

beforeEach(() => vi.clearAllMocks());

describe("all accounts limited", () => {
  it("preserves a missing model as 404 instead of retrying it as a rate limit", async () => {
    mocks.getProviderCredentials.mockResolvedValue({ ...limited(120000), lastErrorCode: 404, lastError: "private upstream details" });
    const res = await handleChat(post());
    expect(res.status).toBe(404);
    expect(res.headers.has("retry-after")).toBe(false);
    expect(await res.text()).not.toContain("private upstream details");
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
  });

  it("waits for a lock that frees within seconds, then serves", async () => {
    mocks.getProviderCredentials
      .mockResolvedValueOnce(limited(300))
      .mockResolvedValueOnce(key);
    mocks.handleChatCore.mockResolvedValueOnce(ok());
    const t0 = Date.now();
    const res = await handleChat(post());
    expect(res.status).toBe(200);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300);
    expect(mocks.getProviderCredentials).toHaveBeenCalledTimes(2);
  });

  it("answers 429 with an exact retry-after when the earliest reset is far away", async () => {
    mocks.getProviderCredentials.mockResolvedValue(limited(30 * 60 * 1000));
    const res = await handleChat(post());
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(29 * 60);
    expect(res.headers.get("x-should-retry")).toBe("true");
    const body = await res.json();
    expect(body.error.type).toBe("rate_limit_error");
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
  });
});
