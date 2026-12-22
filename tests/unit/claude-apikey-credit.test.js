import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCreditExhausted } from "../../open-sse/services/accountFallback.js";
import { PROVIDERS } from "../../open-sse/config/providers.js";
import { getExecutor } from "../../open-sse/executors/index.js";

// A prepaid Console API key sits in the claude pool next to the Max OAuth
// accounts. It is used first (priority), and when its balance is gone it
// leaves rotation instead of being retried every few seconds.

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  updateProviderConnection: vi.fn(),
}));
vi.mock("@/lib/localDb", () => db);
vi.mock("@/lib/network/connectionProxy", () => ({
  pickProxyPoolId: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(async () => ({})),
}));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() }));

const { markAccountUnavailable } = await import("../../src/sse/services/auth.js");

const CREDIT_400 = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." } });
const BILLING_402 = JSON.stringify({ type: "error", error: { type: "billing_error", message: "Billing problem" } });
const RATE_429 = JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit." } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("credit exhaustion detection", () => {
  it("recognizes Anthropic's low-balance 400 and the 402 billing error", () => {
    expect(isCreditExhausted(400, CREDIT_400)).toBe(true);
    expect(isCreditExhausted(402, BILLING_402)).toBe(true);
  });

  it("ignores rate limits and unrelated 400s", () => {
    expect(isCreditExhausted(429, RATE_429)).toBe(false);
    expect(isCreditExhausted(400, "prompt is too long")).toBe(false);
  });
});

describe("prepaid key in the claude pool", () => {
  it("disables an API key once its balance is used up and falls back", async () => {
    db.getProviderConnections.mockResolvedValue([{ id: "key-1", authType: "apikey", name: "Prepaid" }]);
    const res = await markAccountUnavailable("key-1", 400, CREDIT_400, "claude", "claude-opus-5-5");
    expect(res.shouldFallback).toBe(true);
    const disable = db.updateProviderConnection.mock.calls.find(([, u]) => u.isActive === false);
    expect(disable?.[0]).toBe("key-1");
    expect(disable?.[1].autoDisabledReason).toBe("credit_exhausted");
  });

  it("never disables an OAuth account for the same message", async () => {
    db.getProviderConnections.mockResolvedValue([{ id: "max-1", authType: "oauth", name: "Max" }]);
    await markAccountUnavailable("max-1", 400, CREDIT_400, "claude", "claude-opus-5-5");
    expect(db.updateProviderConnection.mock.calls.some(([, u]) => u.isActive === false)).toBe(false);
  });

  it("only locks an API key on a rate limit, it stays in rotation", async () => {
    db.getProviderConnections.mockResolvedValue([{ id: "key-1", authType: "apikey", name: "Prepaid" }]);
    const res = await markAccountUnavailable("key-1", 429, RATE_429, "claude", "claude-opus-5-5");
    expect(res.shouldFallback).toBe(true);
    expect(db.updateProviderConnection.mock.calls.some(([, u]) => u.isActive === false)).toBe(false);
  });
});

describe("claude transport with an API key", () => {
  it("allows API keys next to OAuth in the registry", () => {
    expect(PROVIDERS.claude).toBeTruthy();
  });

  it("sends the key as x-api-key, never as a bearer token", () => {
    const headers = getExecutor("claude").buildHeaders({ apiKey: "sk-ant-api03-test" }, true, null, "claude-opus-5-5", { messages: [] });
    expect(headers["x-api-key"]).toBe("sk-ant-api03-test");
    expect(headers.Authorization).toBeUndefined();
    expect(headers["Anthropic-Beta"]).not.toContain("oauth-2025-04-20");
    expect(headers["Anthropic-Beta"]).toContain("claude-code-20250219");
  });

  it("sends an OAuth token as bearer, as before", () => {
    const headers = getExecutor("claude").buildHeaders({ accessToken: "sk-ant-oat01-test" }, true, null, "claude-opus-5-5", { messages: [] });
    expect(headers.Authorization).toBe("Bearer sk-ant-oat01-test");
    expect(headers["x-api-key"]).toBeUndefined();
    expect(headers["Anthropic-Beta"]).toContain("oauth-2025-04-20");
  });
});

describe("billing block and prepaid keys", () => {
  const billing = { type: "text", text: "x-anthropic-billing-header: cc_version=2.1.330.abc; cc_entrypoint=cli; cch=00000;" };
  const prompt = { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." };

  it("removes Claude Code's billing block for an API key", async () => {
    const { applyCloaking } = await import("../../open-sse/utils/claudeCloaking.js");
    const out = applyCloaking({ system: [billing, prompt], messages: [] }, "sk-ant-api03-test", "s1");
    expect(out.system).toEqual([prompt]);
  });

  it("keeps and injects it for an OAuth token", async () => {
    const { applyCloaking } = await import("../../open-sse/utils/claudeCloaking.js");
    const out = applyCloaking({ system: [prompt], messages: [] }, "sk-ant-oat01-test", "s1");
    expect(out.system[0].text.startsWith("x-anthropic-billing-header:")).toBe(true);
  });

  it("leaves a body without a billing block untouched", async () => {
    const { stripBillingHeader } = await import("../../open-sse/utils/claudeCloaking.js");
    const body = { system: [prompt], messages: [] };
    expect(stripBillingHeader(body)).toBe(body);
  });
});

describe("Console spend limit", () => {
  const SPEND = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC." } });

  it("reads the date the key comes back", async () => {
    const { spendLimitResetMs } = await import("../../open-sse/services/accountFallback.js");
    expect(spendLimitResetMs(400, SPEND, Date.parse("2026-11-22T05:00:00Z"))).toBe(Date.parse("2026-12-01T00:00:00Z"));
    expect(spendLimitResetMs(400, "prompt is too long")).toBeNull();
  });

  it("locks the whole key until then and falls back, without disabling it", async () => {
    db.getProviderConnections.mockResolvedValue([{ id: "key-2", authType: "apikey", name: "Alice" }]);
    const returns = new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const res = await markAccountUnavailable("key-2", 400, SPEND.replace("2026-12-01", returns), "claude", "claude-fable-5-2");
    expect(res.shouldFallback).toBe(true);
    const lock = db.updateProviderConnection.mock.calls.find(([, u]) => u.modelLock___all);
    expect(lock).toBeTruthy();
    expect(new Date(lock[1].modelLock___all).getTime()).toBeGreaterThan(Date.now() + 24 * 3600 * 1000);
    expect(db.updateProviderConnection.mock.calls.some(([, u]) => u.isActive === false)).toBe(false);
  });
});
