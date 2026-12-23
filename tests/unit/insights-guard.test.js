import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/insights exposes cost data and account state and lets the caller edit
// routing rules - it must be admin-only, like /api/usage and /api/models.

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

const { proxy } = await import("../../src/dashboardGuard.js");

function request(pathname, { method = "GET", cookie, headers = {} } = {}) {
  return {
    method,
    nextUrl: { pathname, searchParams: new URL(`http://localhost${pathname}`).searchParams },
    headers: new Headers(headers),
    cookies: { get: vi.fn(() => (cookie ? { value: cookie } : undefined)) },
    url: `http://localhost${pathname}`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSettings.mockResolvedValue({ requireLogin: true });
  mocks.validateApiKey.mockResolvedValue(true);
  mocks.getConsistentMachineId.mockResolvedValue("cli-token");
  mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  mocks.getDashboardAuthSession.mockResolvedValue(null);
  mocks.accessDenialForSecret.mockResolvedValue(null);
});

describe("insights API access", () => {
  for (const path of ["/api/insights", "/api/insights/rules", "/api/insights/limits"]) {
    it(`${path}: rejects anonymous requests`, async () => {
      const res = await proxy(request(path));
      expect(res.status).toBe(401);
    });

    it(`${path}: rejects a non-admin user session`, async () => {
      mocks.verifyDashboardAuthToken.mockResolvedValue(true);
      mocks.getDashboardAuthSession.mockResolvedValue({ role: "user", userId: "u1" });
      mocks.getUserById.mockResolvedValue({ id: "u1", isActive: true });
      const res = await proxy(request(path, { cookie: "jwt" }));
      expect(res.status).toBe(403);
    });

    it(`${path}: lets an admin session through`, async () => {
      mocks.verifyDashboardAuthToken.mockResolvedValue(true);
      mocks.getDashboardAuthSession.mockResolvedValue({ role: "admin", userId: "a1" });
      mocks.getUserById.mockResolvedValue({ id: "a1", isActive: true, role: "admin" });
      const res = await proxy(request(path, { cookie: "jwt" }));
      expect(res).toBe(mocks.nextResponse);
    });
  }

  it("does not accept an LLM API key for rule edits", async () => {
    const res = await proxy(request("/api/insights/rules", { method: "PUT", headers: { authorization: "Bearer sk-anything" } }));
    expect(res.status).toBe(401);
  });

  it("keeps the dashboard page behind login", async () => {
    const res = await proxy(request("/dashboard/insights"));
    expect(res.status).toBe(307);
    expect(res.url).toContain("/login");
  });
});
