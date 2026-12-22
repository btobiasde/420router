import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  jsonResponse: vi.fn((body, init) => ({ status: init?.status || 200, body })),
  getSettings: vi.fn(),
  readSession: vi.fn(),
  fetchOidcDiscovery: vi.fn(),
  probeOidcClientSecret: vi.fn(),
  assertPublicUrlResolved: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: { json: mocks.jsonResponse },
}));
vi.mock("@/lib/localDb", () => ({ getSettings: mocks.getSettings }));
vi.mock("@/lib/auth/currentUser", () => ({
  readSession: mocks.readSession,
  isAdminSession: (session) => !!session && session.role !== "user",
}));
vi.mock("@/lib/auth/oidc", () => ({
  fetchOidcDiscovery: mocks.fetchOidcDiscovery,
  getPublicOrigin: () => "https://router.example",
  probeOidcClientSecret: mocks.probeOidcClientSecret,
}));
vi.mock("@/lib/auth/saml.js", () => ({
  formatX509Certificate: () => "-----BEGIN CERTIFICATE-----\nX\n-----END CERTIFICATE-----",
}));
vi.mock("@/shared/utils/ssrfGuard.js", () => ({ assertPublicUrlResolved: mocks.assertPublicUrlResolved }));

const oidc = await import("../../src/app/api/auth/oidc/test/route.js");
const saml = await import("../../src/app/api/auth/saml/test/route.js");

function post(body) {
  return { json: async () => body, url: "https://router.example/api/auth/oidc/test" };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSettings.mockResolvedValue({ requireLogin: true });
  mocks.assertPublicUrlResolved.mockResolvedValue(undefined);
  mocks.fetchOidcDiscovery.mockResolvedValue({ token_endpoint: "https://idp.example/token" });
  mocks.probeOidcClientSecret.mockResolvedValue({ tested: false, valid: null, message: "skipped" });
});

describe("auth test routes require an admin session", () => {
  it("oidc/test rejects role=user with 403 before any fetch", async () => {
    mocks.readSession.mockResolvedValue({ role: "user", userId: "u1" });
    const res = await oidc.POST(post({ issuerUrl: "https://idp.example" }));
    expect(res.status).toBe(403);
    expect(mocks.fetchOidcDiscovery).not.toHaveBeenCalled();
  });

  it("oidc/test rejects an anonymous session with 403", async () => {
    mocks.readSession.mockResolvedValue(null);
    const res = await oidc.POST(post({ issuerUrl: "https://idp.example" }));
    expect(res.status).toBe(403);
  });

  it("saml/test rejects role=user with 403", async () => {
    mocks.readSession.mockResolvedValue({ role: "user", userId: "u1" });
    const res = await saml.POST(post({ samlEntryPoint: "https://idp.example/sso", samlCert: "cert" }));
    expect(res.status).toBe(403);
  });

  it("allows an admin session", async () => {
    mocks.readSession.mockResolvedValue({ role: "admin" });
    const res = await oidc.POST(post({ issuerUrl: "https://idp.example", clientId: "cid" }));
    expect(res.status).toBe(200);
    expect(mocks.fetchOidcDiscovery).toHaveBeenCalled();
  });
});

describe("auth test routes validate URLs against SSRF", () => {
  it("oidc/test rejects a private issuer URL", async () => {
    mocks.readSession.mockResolvedValue({ role: "admin" });
    mocks.assertPublicUrlResolved.mockRejectedValue(new Error("Blocked URL: internal host"));
    const res = await oidc.POST(post({ issuerUrl: "http://127.0.0.1:8080", clientId: "cid" }));
    expect(res.status).toBe(400);
    expect(mocks.fetchOidcDiscovery).not.toHaveBeenCalled();
  });

  it("saml/test rejects a private entry point", async () => {
    mocks.readSession.mockResolvedValue({ role: "admin" });
    mocks.assertPublicUrlResolved.mockRejectedValue(new Error("Blocked URL: internal host"));
    const res = await saml.POST(post({ samlEntryPoint: "http://169.254.169.254/latest", samlCert: "cert" }));
    expect(res.status).toBe(400);
  });
});
