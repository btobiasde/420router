import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  isAuthenticated: vi.fn(),
  sessionFromRequest: vi.fn(),
  proxyAccountRequest: vi.fn(),
  runTakeover: vi.fn(),
  attachSessionCookie: vi.fn((res) => res),
  originOf: vi.fn(() => "https://router.example"),
  dashboardProxy: vi.fn(async () => ({ status: 401, headers: new Headers(), body: null })),
}));

vi.mock("@/dashboardGuard", () => ({
  proxy: mocks.dashboardProxy,
  isAuthenticated: mocks.isAuthenticated,
}));
vi.mock("@/lib/mimoLoginSession", () => ({
  sessionFromRequest: mocks.sessionFromRequest,
  isAccountProxyPath: () => false,
  isMimoTakeoverPath: () => false,
  takeoverUpstreamPath: () => "",
  proxyAccountRequest: mocks.proxyAccountRequest,
  runTakeover: mocks.runTakeover,
  attachSessionCookie: mocks.attachSessionCookie,
  originOf: mocks.originOf,
}));

const { default: proxy } = await import("../../src/proxy.js");

function request(pathname, cookie) {
  return {
    nextUrl: { pathname, searchParams: new URLSearchParams() },
    headers: new Headers(cookie ? { cookie } : {}),
    url: `https://router.example${pathname}`,
  };
}

let logged;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAuthenticated.mockResolvedValue(true);
  logged = [];
  vi.spyOn(console, "log").mockImplementation((...args) => logged.push(args.join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("mimo login proxy logging", () => {
  it("logs cookie names only, never the cookie values", async () => {
    await proxy(request("/fe/login", "auth_token=jwt-secret; theme=dark; other=also-secret"));

    const line = logged.find((entry) => entry.includes("no-session"));
    expect(line).toBeDefined();
    expect(line).toContain("auth_token");
    expect(line).toContain("theme");
    expect(line).toContain("other");
    expect(line).not.toContain("jwt-secret");
    expect(line).not.toContain("also-secret");
    expect(line).not.toContain("dark");
  });
});
