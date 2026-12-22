import { readFileSync } from "fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { getKilocodeUsage } from "../../open-sse/services/usage/kilocode.js";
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
    const needles = Object.keys(handlers).sort((a, b) => b.length - a.length);
    for (const needle of needles) {
      if (String(url).includes(needle)) {
        const response = handlers[needle];
        return typeof response === "function" ? response() : response;
      }
    }
    return jsonResponse({});
  });
}

describe("Kilocode usage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is registered for OAuth and API-key quota polling", () => {
    expect(USAGE_SUPPORTED_PROVIDERS).toEqual(expect.arrayContaining(["kilocode"]));
    expect(USAGE_APIKEY_PROVIDERS).toEqual(expect.arrayContaining(["kilocode"]));
    const dispatch = readFileSync(new URL("../../open-sse/services/usage.js", import.meta.url), "utf8");
    expect(dispatch).toMatch(/kilocode:\s*\(c\)\s*=>\s*getKilocodeUsage/);
  });

  it("parses a personal credit balance", async () => {
    mockByUrl({
      "/api/profile/balance": jsonResponse({ balance: 12.5, isDepleted: false }),
      "/api/profile": jsonResponse({
        user: { name: "bob", email: "user@example.com" },
        hasPersonalAccount: true,
      }),
    });

    const usage = await getKilocodeUsage("eyJhbGciOiJIUzI1NiJ9.e30.sig");
    expect(usage.message).toBeUndefined();
    expect(usage.plan).toBe("Personal");
    expect(usage.quotas["Remaining (USD)"]).toMatchObject({
      used: 12.5,
      total: 12.5,
      remaining: 100,
      remainingPercentage: 100,
    });
  });

  it("treats a depleted near-zero balance as empty", async () => {
    mockByUrl({
      "/api/profile/balance": jsonResponse({ balance: -0.00001, isDepleted: true }),
      "/api/profile": jsonResponse({ hasPersonalAccount: true }),
    });

    const usage = await getKilocodeUsage("kilo-token");
    expect(usage.message).not.toBe("Usage API not implemented for kilocode");
    expect(usage.quotas["Remaining (USD)"]).toMatchObject({
      used: 0,
      total: 1,
      remaining: 0,
      remainingPercentage: 0,
    });
  });

  it("sends the org header when an org is stored on the connection", async () => {
    mockByUrl({
      "/api/profile/balance": jsonResponse({ balance: 3 }),
      "/api/profile": jsonResponse({
        organizations: [{ id: "org-1", name: "Acme" }],
        selectedOrganizationId: "org-1",
      }),
    });

    const usage = await getKilocodeUsage("kilo-token", null, { orgId: "org-1" });
    expect(usage.plan).toBe("Acme");
    const balanceCall = proxyAwareFetch.mock.calls.find(([url]) => String(url).includes("/balance"));
    expect(balanceCall[1].headers["X-Kilocode-OrganizationID"]).toBe("org-1");
  });

  it("surfaces 401 so the usage route can force-refresh", async () => {
    mockByUrl({
      "/api/profile/balance": jsonResponse({ error: "unauthorized" }, 401),
      "/api/profile": jsonResponse({ error: "unauthorized" }, 401),
    });

    const usage = await getKilocodeUsage("expired");
    expect(usage.message).toMatch(/401/);
    expect(usage.message.toLowerCase()).toMatch(/unauthorized|expired/);
  });

  it("normalizes Kilocode quota rows for the dashboard table", () => {
    const rows = parseQuotaData("kilocode", {
      plan: "Personal",
      quotas: {
        "Remaining (USD)": {
          used: 4,
          total: 4,
          remaining: 100,
          remainingPercentage: 100,
        },
      },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        name: "Remaining (USD)",
        used: 4,
        remainingPercentage: 100,
      }),
    ]);
  });
});
