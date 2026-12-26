// A request turned away because every account is locked never reaches chatCore,
// so chat.js has to put it on record: once, and only when nothing served it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  credentials: vi.fn(), core: vi.fn(), recorded: [], live: [],
  combos: { astri: ["cx/gpt-6.3-astra"], both: ["cx/gpt-6.3-astra", "cc/claude-opus-5-6"] },
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false }),
  getModelAliases: async () => ({}),
  getComboByName: async (name) => (mocks.combos[name] ? { name, models: mocks.combos[name] } : null),
  getProviderNodes: async () => [],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ recordRequestError: (e) => { mocks.recorded.push(e); } }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("open-sse/services/liveSessions.js", async (original) => ({
  ...(await original()), noteRejectedRequest: (e) => { mocks.live.push(e); },
}));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.credentials,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: true })),
  clearAccountError: vi.fn(),
  extractApiKey: () => null,
  isValidApiKey: async () => true,
  accessLimitResponse: async () => null,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: async (_p, c) => c, updateProviderCredentials: vi.fn() }));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.core }));

const { handleChat } = await import("../../src/sse/handlers/chat.js");

const post = (model) => handleChat(new Request("http://localhost/v1/messages", {
  method: "POST",
  headers: { "Content-Type": "application/json", "anthropic-version": "2023-06-01" },
  body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: "user", content: "hi" }] }),
}));
const RESET = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString();
const locked = (over = {}) => ({ allRateLimited: true, retryAfter: RESET, retryAfterHuman: "reset after 4h", lastError: "[429] limit", lastErrorCode: 429, ...over });
const account = { connectionId: "c1", connectionName: "one", authType: "oauth", accessToken: "t" };
const served = () => ({ success: true, response: Response.json({ content: [{ type: "text", text: "ok" }] }) });

beforeEach(() => { vi.clearAllMocks(); mocks.recorded.length = 0; mocks.live.length = 0; });

describe("rejected requests", () => {
  it.each(["cx/gpt-6.3-astra", "astri"])("records %s once when all accounts are locked", async (model) => {
    mocks.credentials.mockResolvedValue(locked());
    expect((await post(model)).status).toBe(429);
    expect(mocks.recorded).toEqual([expect.objectContaining({ provider: "codex", model: "gpt-6.3-astra", requestedModel: model, status: 429, message: `Not sent: every account is limited until ${RESET}` })]);
    expect(mocks.live).toEqual([expect.objectContaining({ provider: "codex", model: "gpt-6.3-astra" })]);
  });

  it("records nothing when the next combo model serves", async () => {
    mocks.credentials.mockImplementation(async (provider) => (provider === "codex" ? locked() : account));
    mocks.core.mockImplementation(async () => served());
    expect((await post("both")).status).toBe(200);
    expect(mocks.recorded).toEqual([]);
    expect(mocks.live).toEqual([]);
  });

  it("leaves a request with an upstream attempt to chatCore", async () => {
    mocks.credentials.mockResolvedValueOnce(account).mockResolvedValue(locked());
    mocks.core.mockResolvedValue({ success: false, status: 429, error: "limit", response: new Response("{}", { status: 429 }) });
    expect((await post("cx/gpt-6.3-astra")).status).toBe(429);
    expect(mocks.core).toHaveBeenCalledTimes(1);
    expect(mocks.recorded).toEqual([]);
  });

  it("records an authentication lock as 503", async () => {
    mocks.credentials.mockResolvedValue(locked({ lastErrorCode: 401 }));
    expect((await post("cx/gpt-6.3-astra")).status).toBe(503);
    expect(mocks.recorded).toEqual([expect.objectContaining({ status: 503, message: "Not sent: every account failed authentication" })]);
  });

  it("does not count configured off-hours", async () => {
    mocks.credentials.mockResolvedValue(locked({ offHours: true, lastError: "outside usage hours" }));
    expect((await post("cx/gpt-6.3-astra")).status).toBe(429);
    expect(mocks.recorded).toEqual([]);
  });
});
