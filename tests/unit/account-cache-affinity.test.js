// A prompt cache belongs to one account. A running conversation stays on the
// account that served it last, as long as that account may be used.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ connections: [], settings: {} }));
vi.mock("@/lib/localDb", () => ({
  getProviderConnections: vi.fn(async () => mocks.connections),
  getProviderConnectionById: vi.fn(), updateProviderConnection: vi.fn(), validateApiKey: vi.fn(),
  getSettings: vi.fn(async () => mocks.settings), getProxyPools: vi.fn(async () => []),
}));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: vi.fn(async () => ({})), pickProxyPoolId: vi.fn() }));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

const { getProviderCredentials } = await import("../../src/sse/services/auth.js");
const { beginSessionRequest, resetLiveSessions, warmConnectionFor } = await import("../../open-sse/services/liveSessions.js");

const PROVIDER = "opencode-go";
const account = (id, over = {}) => ({ id, name: id, provider: PROVIDER, isActive: true, authType: "apikey", apiKey: "k", ...over });
const pick = async (warmConnectionId, exclude = null) => (await getProviderCredentials(PROVIDER, exclude, "m", { warmConnectionId }))?.connectionId;

beforeEach(() => {
  mocks.connections = [account("first"), account("second")];
  mocks.settings = {};
  resetLiveSessions();
});

describe("account selection", () => {
  it("uses the first account for a new conversation", async () => {
    expect(await pick(null)).toBe("first");
    expect(await pick("gone")).toBe("first");
  });

  it("keeps a running conversation on its account", async () => {
    expect(await pick("second")).toBe("second");
  });

  it("moves on when that account failed or is locked", async () => {
    expect(await pick("second", new Set(["second"]))).toBe("first");
    mocks.connections[1].modelLock_m = new Date(Date.now() + 60000).toISOString();
    expect(await pick("second")).toBe("first");
  });

  it("does not hold a conversation on a paid key once the subscription is free", async () => {
    mocks.connections = [account("sub", { authType: "oauth", accessToken: "t" }), account("paid")];
    expect(await pick("paid")).toBe("sub");
  });
});

describe("warmConnectionFor", () => {
  const request = (connectionId, provider = PROVIDER) => beginSessionRequest({ sessionId: "s", provider, connectionId, model: "m", body: { messages: [] } });

  it("returns the last account of this provider", () => {
    vi.useFakeTimers();
    try {
      request("first"); vi.advanceTimersByTime(1000);
      request("second"); vi.advanceTimersByTime(1000);
      request("other", "claude");
      expect(warmConnectionFor("s", PROVIDER)).toBe("second");
      expect(warmConnectionFor("s", "codex")).toBeNull();
      expect(warmConnectionFor("unknown", PROVIDER)).toBeNull();
      vi.advanceTimersByTime(61 * 60 * 1000);
      expect(warmConnectionFor("s", PROVIDER)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
