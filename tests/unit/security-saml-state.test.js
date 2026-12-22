import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  deleteCookie: vi.fn(),
  setCookie: vi.fn(),
  validateSamlResponse: vi.fn(),
  setDashboardAuthCookie: vi.fn(),
  recordFail: vi.fn(),
  recordSuccess: vi.fn(),
  state: "req-123",
}));

vi.mock("next/server", () => ({
  NextResponse: { redirect: vi.fn((url) => ({ status: 307, url: String(url) })) },
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name) => (name === "saml_state" && mocks.state ? { value: mocks.state } : undefined),
    delete: mocks.deleteCookie,
    set: mocks.setCookie,
  })),
}));
vi.mock("@/lib/localDb", () => ({ getSettings: mocks.getSettings }));
vi.mock("@/lib/auth/saml.js", () => ({
  getSamlBaseUrl: () => "https://router.example",
  isSamlConfigured: () => true,
  pickSamlDisplayName: () => "SAML user",
  pickSamlEmail: () => "user@example.com",
  validateSamlResponse: mocks.validateSamlResponse,
}));
vi.mock("@/lib/auth/dashboardSession", () => ({ setDashboardAuthCookie: mocks.setDashboardAuthCookie }));
vi.mock("@/lib/auth/loginLimiter", () => ({
  checkLock: () => ({ locked: false }),
  recordFail: mocks.recordFail,
  recordSuccess: mocks.recordSuccess,
  getClientIp: () => "1.2.3.4",
}));

const { POST } = await import("../../src/app/api/auth/saml/acs/route.js");

function acsRequest() {
  return {
    url: "https://router.example/api/auth/saml/acs",
    headers: new Headers(),
    formData: async () => ({ get: () => "PHNhbWw+PC9zYW1sPg==" }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = "req-123";
  mocks.getSettings.mockResolvedValue({ samlCert: "cert" });
});

describe("SAML ACS rejects responses without a state cookie", () => {
  it("redirects with saml_missing_state and never validates the response", async () => {
    mocks.state = "";
    const res = await POST(acsRequest());
    expect(res.status).toBe(307);
    expect(res.url).toContain("error=saml_missing_state");
    expect(mocks.validateSamlResponse).not.toHaveBeenCalled();
    expect(mocks.setDashboardAuthCookie).not.toHaveBeenCalled();
    expect(mocks.recordFail).toHaveBeenCalled();
  });

  it("validates against the stored request id when the cookie exists", async () => {
    mocks.validateSamlResponse.mockResolvedValue({ email: "user@example.com" });
    const res = await POST(acsRequest());
    expect(mocks.validateSamlResponse).toHaveBeenCalledWith(expect.anything(), expect.anything(), "req-123", expect.anything());
    expect(mocks.setDashboardAuthCookie).toHaveBeenCalled();
    expect(res.url).toContain("/dashboard");
  });
});
