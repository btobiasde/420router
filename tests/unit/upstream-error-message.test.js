import { beforeEach, describe, expect, it, vi } from "vitest";

const updateProviderConnection = vi.fn(async () => {});
vi.mock("@/lib/localDb", () => ({
  getProviderConnections: vi.fn(async () => [{ id: "c1", name: "one", authType: "apikey" }]),
  updateProviderConnection,
  validateApiKey: vi.fn(),
  getSettings: vi.fn(async () => ({})),
  getProxyPools: vi.fn(async () => []),
}));

const { describeUpstreamError } = await import("../../open-sse/utils/error.js");
const { markAccountUnavailable } = await import("../../src/sse/services/auth.js");

const NOW = 1_800_000_000_000;
const bare = JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Error" } });

describe("describeUpstreamError", () => {
  it("keeps a real provider message", () => {
    const body = JSON.stringify({ error: { message: "This request would exceed your account's rate limit." } });
    expect(describeUpstreamError(body, 429, new Headers(), NOW)).toBe(body);
    expect(describeUpstreamError("Bad gateway", 502, new Headers(), NOW)).toBe("Bad gateway");
  });

  it("names the limit and its reset from the headers", () => {
    const headers = new Headers({
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-representative-claim": "five_hour",
      "anthropic-ratelimit-unified-reset": String(NOW / 1000 + 4320),
    });
    expect(describeUpstreamError(bare, 429, headers, NOW)).toBe("Rate limited (five_hour), resets in 1 h 12 min");
  });

  it("falls back to status and error type", () => {
    expect(describeUpstreamError(bare, 429, new Headers(), NOW)).toBe("HTTP 429 rate_limit_error without a message from the provider");
    expect(describeUpstreamError("", 500, new Headers(), NOW)).toBe("HTTP 500 without a message from the provider");
  });
});

describe("markAccountUnavailable", () => {
  beforeEach(() => updateProviderConnection.mockClear());

  it("locks only the model when it is missing", async () => {
    await markAccountUnavailable("c1", 404, "This model is unavailable for free", "openrouter", "some/model:free");
    const update = updateProviderConnection.mock.calls[0]?.[1];
    expect(Object.keys(update).some((key) => key.startsWith("modelLock_"))).toBe(true);
    expect(update).not.toHaveProperty("testStatus");
  });

  it("marks the account on a rate limit", async () => {
    await markAccountUnavailable("c1", 429, "Rate limit exceeded", "openrouter", "some/model");
    expect(updateProviderConnection.mock.calls[0][1].testStatus).toBe("unavailable");
  });
});
