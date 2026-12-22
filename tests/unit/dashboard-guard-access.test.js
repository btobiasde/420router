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

function request(pathname, headers = {}, cookie) {
  return {
    method: "GET",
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
  mocks.verifyDashboardAuthToken.mockResolvedValue(true);
  mocks.accessDenialForSecret.mockResolvedValue(null);
});

describe("account limits on the public LLM API", () => {
  it("rejects a key of a disabled account on every /v1 path, not only chat", async () => {
    mocks.accessDenialForSecret.mockResolvedValue({ status: 403, message: "Account disabled" });
    for (const path of ["/v1/videos/generations", "/v1beta/models/x:generateContent", "/v1/chat/completions"]) {
      const response = await proxy(request(path, { authorization: "Bearer sk-user" }));
      expect(response.status).toBe(403);
    }
  });

  it("checks the key sent as x-goog-api-key or ?key=", async () => {
    mocks.accessDenialForSecret.mockResolvedValue({ status: 429, message: "Monthly limit reached" });
    expect((await proxy(request("/v1beta/models/x", { "x-goog-api-key": "sk-goog" }))).status).toBe(429);
    expect(mocks.accessDenialForSecret).toHaveBeenLastCalledWith("sk-goog");
    expect((await proxy(request("/v1beta/models/x?key=sk-query"))).status).toBe(429);
  });

  it("passes a key without denial", async () => {
    const response = await proxy(request("/v1/chat/completions", { authorization: "Bearer sk-ok" }));
    expect(response).toBe(mocks.nextResponse);
  });
});

describe("dashboard sessions of disabled users", () => {
  it("rejects an API call from a disabled user's session", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue({ role: "user", userId: "u1" });
    mocks.getUserById.mockResolvedValue({ id: "u1", isActive: false });
    const response = await proxy(request("/api/keys", {}, "jwt"));
    expect(response.status).toBe(401);
  });

  it("rejects a session whose user was deleted", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue({ role: "admin", userId: "gone" });
    mocks.getUserById.mockResolvedValue(null);
    const response = await proxy(request("/api/settings", {}, "jwt"));
    expect(response.status).toBe(401);
  });

  it("lets an active user reach their own key API", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue({ role: "user", userId: "u1" });
    mocks.getUserById.mockResolvedValue({ id: "u1", isActive: true });
    const response = await proxy(request("/api/keys", {}, "jwt"));
    expect(response).toBe(mocks.nextResponse);
  });
});

describe("agent limits route", () => {
  it("is closed to non-admin users and open to admins", async () => {
    mocks.getUserById.mockResolvedValue({ id: "u1", isActive: true, role: "user" });
    mocks.getDashboardAuthSession.mockResolvedValue({ role: "user", userId: "u1" });
    for (const method of ["GET", "PUT"]) {
      const response = await proxy({ ...request("/api/providers/claude/agent-limits", {}, "jwt"), method });
      expect(response.status).toBe(403);
    }
    mocks.getUserById.mockResolvedValue({ id: "a1", isActive: true, role: "admin" });
    expect(await proxy(request("/api/providers/claude/agent-limits", {}, "jwt"))).toBe(mocks.nextResponse);
  });
});
