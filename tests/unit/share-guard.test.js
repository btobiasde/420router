import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  nextResponse: Symbol("next"),
  jsonResponse: vi.fn((body, init) => ({ status: init?.status || 200, body })),
  getSettings: vi.fn(),
  validateApiKey: vi.fn(),
  getConsistentMachineId: vi.fn(),
  verifyDashboardAuthToken: vi.fn(),
  getDashboardAuthSession: vi.fn(),
  getUserById: vi.fn(),
  accessDenialForSecret: vi.fn(),
  requestLimitDenial: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    next: vi.fn(() => mocks.nextResponse),
    json: mocks.jsonResponse,
    redirect: vi.fn((url) => ({ status: 307, url: String(url) })),
  },
}));
vi.mock("@/lib/localDb", () => ({ getSettings: mocks.getSettings, validateApiKey: mocks.validateApiKey }));
vi.mock("@/shared/utils/machineId", () => ({ getConsistentMachineId: mocks.getConsistentMachineId }));
vi.mock("@/lib/auth/dashboardSession", () => ({
  verifyDashboardAuthToken: mocks.verifyDashboardAuthToken,
  getDashboardAuthSession: mocks.getDashboardAuthSession,
}));
vi.mock("@/lib/db/repos/usersRepo.js", () => ({ getUserById: mocks.getUserById }));
vi.mock("@/lib/access/enforce.js", () => ({ accessDenialForSecret: mocks.accessDenialForSecret }));
vi.mock("@/lib/access/requestLimit.js", () => ({ requestLimitDenial: mocks.requestLimitDenial }));

const { proxy } = await import("../../src/dashboardGuard.js");

function request(pathname, headers = {}) {
  return {
    method: "GET",
    nextUrl: { pathname, searchParams: new URL(`http://localhost${pathname}`).searchParams },
    headers: new Headers(headers),
    cookies: { get: vi.fn(() => undefined) },
    url: `http://localhost${pathname}`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSettings.mockResolvedValue({ requireLogin: true });
  mocks.validateApiKey.mockResolvedValue(false);
  mocks.getConsistentMachineId.mockResolvedValue("cli-token");
  mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  mocks.getDashboardAuthSession.mockResolvedValue(null);
  mocks.accessDenialForSecret.mockResolvedValue(null);
  mocks.requestLimitDenial.mockResolvedValue(null);
});

describe("share paths are public in the dashboard guard", () => {
  it("lets share pages through without a session", async () => {
    const response = await proxy(request("/share/abc123"));
    expect(response).toBe(mocks.nextResponse);
  });

  it("lets share API routes through without a session or API key", async () => {
    for (const p of ["/api/share/abc123/summary", "/api/share/abc123/usage?period=7d", "/api/share/abc123/regenerate"]) {
      const response = await proxy(request(p));
      expect(response).toBe(mocks.nextResponse);
    }
    expect(mocks.validateApiKey).not.toHaveBeenCalled();
  });

  it("still requires a session for the admin share-link routes", async () => {
    const response = await proxy(request("/api/access/share-links?apiKeyId=k1"));
    expect(response.status).toBe(401);
  });
});
