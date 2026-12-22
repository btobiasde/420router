import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  nextResponse: Symbol("next"),
  jsonResponse: vi.fn((body, init) => ({ status: init?.status || 200, body, headers: init?.headers })),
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

const { proxy, __test__ } = await import("../../src/dashboardGuard.js");

function request(pathname, headers = {}, cookie) {
  return {
    method: "POST",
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
  mocks.requestLimitDenial.mockResolvedValue(null);
});

describe("/systemone runs through the same middleware checks as /v1", () => {
  it("is treated as a public LLM prefix, like the rewrite target it maps to", () => {
    expect(__test__.isPublicLlmApi("/systemone")).toBe(true);
    expect(__test__.isPublicLlmApi("/v1/chat/completions")).toBe(true);
    expect(__test__.isPublicLlmApi("/api/settings")).toBe(false);
  });

  it("rejects a remote request without an API key", async () => {
    mocks.validateApiKey.mockResolvedValue(false);
    const response = await proxy(request("/systemone"));
    expect(response.status).toBe(401);
  });

  it("rejects a key whose account is disabled", async () => {
    mocks.accessDenialForSecret.mockResolvedValue({ status: 403, message: "Account disabled" });
    const response = await proxy(request("/systemone", { authorization: "Bearer sk-disabled" }));
    expect(response.status).toBe(403);
    expect(mocks.accessDenialForSecret).toHaveBeenCalledWith("sk-disabled");
  });

  it("rejects a key over its request limit", async () => {
    mocks.requestLimitDenial.mockResolvedValue({ message: "Request limit reached", retryAfter: 12 });
    const response = await proxy(request("/systemone", { authorization: "Bearer sk-fast" }));
    expect(response.status).toBe(429);
    expect(response.headers?.["Retry-After"]).toBe("12");
  });

  it("passes a valid key without denial", async () => {
    const response = await proxy(request("/systemone", { authorization: "Bearer sk-ok" }));
    expect(response).toBe(mocks.nextResponse);
    expect(mocks.accessDenialForSecret).toHaveBeenLastCalledWith("sk-ok");
  });
});
