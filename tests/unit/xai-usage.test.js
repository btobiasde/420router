import { readFileSync } from "fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { getXaiUsage } from "../../open-sse/services/usage/xai.js";
import { USAGE_APIKEY_PROVIDERS, USAGE_SUPPORTED_PROVIDERS } from "../../src/shared/constants/providers.js";
import { parseQuotaData } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockByUrl(handlers) {
  proxyAwareFetch.mockImplementation(async (url) => {
    for (const [needle, response] of Object.entries(handlers)) {
      if (String(url).includes(needle)) {
        return typeof response === "function" ? response() : response;
      }
    }
    return jsonResponse({});
  });
}

describe("xAI usage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is registered for OAuth and API-key quota polling", () => {
    expect(USAGE_SUPPORTED_PROVIDERS).toEqual(expect.arrayContaining(["xai"]));
    expect(USAGE_APIKEY_PROVIDERS).toEqual(expect.arrayContaining(["xai"]));
    const dispatch = readFileSync(new URL("../../open-sse/services/usage.js", import.meta.url), "utf8");
    expect(dispatch).toMatch(/xai:\s*\(c\)\s*=>\s*getXaiUsage/);
  });

  it("returns a credential message instead of not-implemented when no token is stored", async () => {
    const usage = await getXaiUsage(null, null);
    expect(usage.message).toMatch(/No xAI credentials/i);
    expect(usage.message).not.toBe("Usage API not implemented for xai");
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });

  it("parses SuperGrok weekly credits from CLI-proxy billing + settings", async () => {
    mockByUrl({
      "/v1/billing": jsonResponse({
        config: {
          creditUsagePercent: 32,
          currentPeriod: {
            type: "USAGE_PERIOD_TYPE_WEEKLY",
            start: "2026-09-08T00:00:00Z",
            end: "2026-09-15T00:00:00Z",
          },
          onDemandCap: { val: 5000 },
          onDemandUsed: { val: 1000 },
          prepaidBalance: { val: 1250 },
          productUsage: [
            { product: "PRODUCT_GROK_BUILD", usagePercent: 29 },
            { product: "GrokChat", usagePercent: 3 },
          ],
        },
        subscriptionTier: "SuperGrok",
      }),
      "/v1/user": jsonResponse({ subscriptionTier: "SuperGrok", hasGrokCodeAccess: true }),
      "/v1/settings": jsonResponse({ subscription_tier_display: "SuperGrok" }),
    });

    const usage = await getXaiUsage("eyJhbGciOiJIUzI1NiJ9.e30.sig");

    expect(usage.message).toBeUndefined();
    expect(usage.plan).toBe("SuperGrok");
    expect(usage.quotas["Weekly credits"]).toMatchObject({
      used: 32,
      total: 100,
      remaining: 68,
      remainingPercentage: 68,
      resetAt: "2026-09-15T00:00:00.000Z",
    });
    expect(usage.quotas["Grok Build"]).toMatchObject({ used: 29, remaining: 71 });
    expect(usage.quotas["Grok Chat"]).toMatchObject({ used: 3, remaining: 97 });
    expect(usage.quotas["Pay as you go"]).toMatchObject({ used: 20, remaining: 80 });
    expect(usage.quotas["Prepaid credits (USD)"]).toMatchObject({
      used: 0,
      total: 12.5,
      remainingPercentage: 100,
    });

    const billingCall = proxyAwareFetch.mock.calls.find(([url]) => String(url).includes("/v1/billing"));
    expect(billingCall[1].headers["X-XAI-Token-Auth"]).toBe("xai-grok-cli");
    expect(billingCall[1].headers.Authorization).toMatch(/^Bearer eyJ/);
  });

  it("returns a free-trial plan instead of not-implemented when billing is sparse", async () => {
    mockByUrl({
      "/v1/billing": jsonResponse({
        config: { topUpMethod: "TOP_UP_METHOD_SAVED_PAYMENT_METHOD" },
      }),
      "/v1/user": jsonResponse({ subscriptionTier: null, hasGrokCodeAccess: true }),
      "/v1/settings": jsonResponse({ subscription_tier_display: null }),
    });

    const usage = await getXaiUsage("oauth-access-token");

    expect(usage.message).not.toBe("Usage API not implemented for xai");
    expect(usage.plan).toBe("Grok Build (free trial)");
    expect(usage.message).toBeUndefined();
    expect(usage.quotas["Grok Build"]).toMatchObject({
      used: 0,
      total: 0,
      remaining: 100,
      unlimited: true,
    });
  });

  it("falls back to monthlyLimit/used when creditUsagePercent is absent", async () => {
    mockByUrl({
      "/v1/billing": jsonResponse({
        config: {
          monthlyLimit: { val: 2000 },
          used: { val: 500 },
          billingPeriodEnd: "2026-10-01T00:00:00Z",
        },
      }),
      "/v1/user": jsonResponse({}),
      "/v1/settings": jsonResponse({}),
    });

    const usage = await getXaiUsage("oauth-access-token");

    expect(usage.quotas.Credits).toMatchObject({
      used: 25,
      remaining: 75,
      resetAt: "2026-10-01T00:00:00.000Z",
    });
  });

  it("surfaces 401 so the usage route can force-refresh OAuth", async () => {
    mockByUrl({
      "/v1/billing": jsonResponse({ error: "unauthorized" }, 401),
    });

    const usage = await getXaiUsage("expired-token");

    expect(usage.quotas).toBeUndefined();
    expect(usage.message).toMatch(/401/);
    expect(usage.message.toLowerCase()).toMatch(/unauthorized|expired/);
  });

  it("does not send inference API keys to the Grok CLI proxy", async () => {
    mockByUrl({
      "/v1/api-key": jsonResponse({
        name: "prod key",
        team_id: "team-1",
        api_key_blocked: false,
        api_key_disabled: false,
        team_blocked: false,
      }),
    });

    const usage = await getXaiUsage(null, "xai-inference-secret");

    expect(proxyAwareFetch.mock.calls.every(([url]) => !String(url).includes("cli-chat-proxy"))).toBe(true);
    expect(proxyAwareFetch.mock.calls[0][0]).toBe("https://api.x.ai/v1/api-key");
    expect(usage.plan).toBe("prod key");
    expect(usage.message).toMatch(/console\.x\.ai/i);
    expect(usage.message).not.toBe("Usage API not implemented for xai");
  });

  it("treats an xai- accessToken as an API key, not OAuth", async () => {
    mockByUrl({
      "/v1/api-key": jsonResponse({ name: "imported key" }, 200),
    });

    const usage = await getXaiUsage("xai-also-an-api-key");

    expect(proxyAwareFetch.mock.calls[0][0]).toBe("https://api.x.ai/v1/api-key");
    expect(usage.plan).toBe("imported key");
  });

  it("normalizes xAI quota rows for the dashboard table", () => {
    const rows = parseQuotaData("xai", {
      plan: "SuperGrok",
      quotas: {
        "Weekly credits": {
          used: 40,
          total: 100,
          remaining: 60,
          remainingPercentage: 60,
          resetAt: "2026-09-20T00:00:00.000Z",
        },
      },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        name: "Weekly credits",
        used: 40,
        total: 100,
        remainingPercentage: 60,
        resetAt: "2026-09-20T00:00:00.000Z",
      }),
    ]);
  });
});
