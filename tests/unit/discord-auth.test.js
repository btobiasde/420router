import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  touchLastLogin: vi.fn(async () => {}),
  cookieStore: { values: new Map(), set: vi.fn(), get: vi.fn(), delete: vi.fn() },
  redirect: vi.fn((url) => ({ type: "redirect", url: String(url) })),
  json: vi.fn((body, init) => ({ type: "json", status: init?.status || 200, body, headers: init?.headers })),
  getUserByDiscordId: vi.fn(),
  getUserById: vi.fn(),
  getPrimaryAdmin: vi.fn(),
  setUserDiscordId: vi.fn(),
  setDashboardAuthCookie: vi.fn(),
  getDashboardAuthSession: vi.fn(),
  next: Symbol("next"),
  guardJson: vi.fn((body, init) => ({ type: "json", status: init?.status || 200, body })),
  getSettings: vi.fn(),
  validateApiKey: vi.fn(),
  getConsistentMachineId: vi.fn(),
  verifyDashboardAuthToken: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: Object.assign(
    class {
      constructor(body, init) {
        this.body = body;
        this.status = init?.status || 200;
      }
    },
    { redirect: mocks.redirect, json: mocks.json, next: () => mocks.next }
  ),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  validateApiKey: mocks.validateApiKey,
}));

vi.mock("@/lib/db/repos/settingsRepo.js", () => ({
  getSettings: mocks.getSettings,
}));

vi.mock("@/lib/auth/currentUser", () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock("@/shared/utils/machineId", () => ({
  getConsistentMachineId: mocks.getConsistentMachineId,
}));

vi.mock("@/lib/access/enforce.js", () => ({
  accessDenialForSecret: vi.fn(async () => null),
}));

vi.mock("@/lib/access/requestLimit.js", () => ({
  requestLimitDenial: vi.fn(async () => null),
}));

vi.mock("next/headers", () => ({
  cookies: async () => mocks.cookieStore,
}));

vi.mock("@/lib/db/repos/usersRepo.js", () => ({
  getUserByDiscordId: mocks.getUserByDiscordId,
  getUserById: mocks.getUserById,
  getPrimaryAdmin: mocks.getPrimaryAdmin,
  setUserDiscordId: mocks.setUserDiscordId,
  touchLastLogin: mocks.touchLastLogin,
}));

vi.mock("@/lib/auth/dashboardSession", () => ({
  setDashboardAuthCookie: mocks.setDashboardAuthCookie,
  getDashboardAuthSession: mocks.getDashboardAuthSession,
  verifyDashboardAuthToken: mocks.verifyDashboardAuthToken,
  shouldUseSecureCookie: () => false,
}));

const discordModule = await import("../../src/lib/auth/discord.js");
const startRoute = await import("../../src/app/api/auth/discord/start/route.js");
const callbackRoute = await import("../../src/app/api/auth/discord/callback/route.js");
const linkRoute = await import("../../src/app/api/auth/discord/link/route.js");
const unlinkRoute = await import("../../src/app/api/auth/discord/unlink/route.js");
const testRoute = await import("../../src/app/api/auth/discord/test/route.js");
const { proxy: dashboardProxy } = await import("../../src/dashboardGuard.js");

const CLIENT_ID = "1234567890";
const CLIENT_SECRET = "test-secret";

function cookieStoreWith(values = {}) {
  const map = new Map(Object.entries(values));
  mocks.cookieStore.values = map;
  mocks.cookieStore.get = vi.fn((name) => (map.has(name) ? { value: map.get(name) } : undefined));
  mocks.cookieStore.set = vi.fn((name, value) => map.set(name, value));
  mocks.cookieStore.delete = vi.fn((name) => map.delete(name));
  return mocks.cookieStore;
}

function requestWith(params = {}) {
  const url = new URL("https://router.example.com/api/auth/discord/callback");
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const headers = new Headers({ host: "router.example.com", "x-forwarded-proto": "https" });
  return { url: url.toString(), headers, nextUrl: { searchParams: url.searchParams } };
}

const callbackRequest = requestWith;

function mockDiscordHttp({ userId = "111", ok = true } = {}) {
  const fetchMock = vi.fn(async (input) => {
    const url = String(input);
    if (url === "https://discord.com/api/oauth2/token") {
      return ok
        ? { ok: true, status: 200, json: async () => ({ access_token: "access-token", token_type: "Bearer" }) }
        : { ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) };
    }
    if (url === "https://discord.com/api/users/@me") {
      return { ok: true, status: 200, json: async () => ({ id: userId, username: "tester" }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const ADMIN_ID = "123456789012345678";

describe("discord auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BASE_URL", "https://router.example.com");
    process.env.DISCORD_CLIENT_ID = CLIENT_ID;
    process.env.DISCORD_CLIENT_SECRET = CLIENT_SECRET;
    process.env.DISCORD_ADMIN_IDS = ADMIN_ID;
    mocks.getSettings.mockResolvedValue({});
    cookieStoreWith({});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    delete process.env.DISCORD_CLIENT_ID;
    delete process.env.DISCORD_CLIENT_SECRET;
    delete process.env.DISCORD_ADMIN_IDS;
  });

  it("start redirects to Discord and sets state, verifier and PKCE cookies", async () => {
    const response = await startRoute.GET(new Request("https://router.example.com/api/auth/discord/start", { headers: { host: "router.example.com", "x-forwarded-proto": "https" } }));

    expect(response.type).toBe("redirect");
    const target = new URL(response.url);
    expect(target.origin).toBe("https://discord.com");
    expect(target.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(target.searchParams.get("scope")).toBe("identify");
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("redirect_uri")).toBe("https://router.example.com/api/auth/discord/callback");

    const state = target.searchParams.get("state");
    expect(mocks.cookieStore.values.get(discordModule.DISCORD_COOKIE_NAMES.state)).toBe(state);
    expect(mocks.cookieStore.values.get(discordModule.DISCORD_COOKIE_NAMES.verifier)).toBeTruthy();
  });

  it("start returns 404 when Discord is not configured", async () => {
    delete process.env.DISCORD_CLIENT_SECRET;
    const response = await startRoute.GET(new Request("https://router.example.com/api/auth/discord/start"));
    expect(response.status).toBe(404);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("callback rejects a state mismatch and clears the cookies", async () => {
    mockDiscordHttp();
    cookieStoreWith({
      [discordModule.DISCORD_COOKIE_NAMES.state]: "expected-state",
      [discordModule.DISCORD_COOKIE_NAMES.verifier]: "verifier",
    });

    const response = await callbackRoute.GET(callbackRequest({ code: "code", state: "other-state" }));

    expect(response.url).toBe("https://router.example.com/login?error=discord");
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith(discordModule.DISCORD_COOKIE_NAMES.state);
    expect(mocks.setDashboardAuthCookie).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("callback rejects an unknown Discord id without creating anything", async () => {
    mockDiscordHttp({ userId: "555" });
    cookieStoreWith({ [discordModule.DISCORD_COOKIE_NAMES.state]: "s1", [discordModule.DISCORD_COOKIE_NAMES.verifier]: "v1" });
    mocks.getUserByDiscordId.mockResolvedValue(null);

    const response = await callbackRoute.GET(callbackRequest({ code: "code", state: "s1" }));

    expect(mocks.getUserByDiscordId).toHaveBeenCalledWith("555");
    expect(mocks.setDashboardAuthCookie).not.toHaveBeenCalled();
    expect(response.url).toBe("https://router.example.com/login?error=discord");
  });

  it("callback logs in a linked user and passes the user role", async () => {
    mockDiscordHttp({ userId: "111" });
    cookieStoreWith({ [discordModule.DISCORD_COOKIE_NAMES.state]: "s2", [discordModule.DISCORD_COOKIE_NAMES.verifier]: "v2" });
    mocks.getUserByDiscordId.mockResolvedValue({ id: "u1", username: "alice", role: "user", isActive: true });

    const response = await callbackRoute.GET(callbackRequest({ code: "code", state: "s2" }));

    expect(mocks.setDashboardAuthCookie).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ userId: "u1", role: "user", username: "alice", discord: true, discordId: "111" })
    );
    expect(response.url).toBe("https://router.example.com/dashboard");
  });

  it("callback logs an admin id in as admin even without a linked user", async () => {
    mockDiscordHttp({ userId: ADMIN_ID });
    cookieStoreWith({ [discordModule.DISCORD_COOKIE_NAMES.state]: "s3", [discordModule.DISCORD_COOKIE_NAMES.verifier]: "v3" });
    mocks.getUserByDiscordId.mockResolvedValue(null);
    mocks.getPrimaryAdmin.mockResolvedValue({ id: "admin-1", username: "alice", role: "admin", isActive: true });

    const response = await callbackRoute.GET(callbackRequest({ code: "code", state: "s3" }));

    expect(mocks.setDashboardAuthCookie).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ userId: "admin-1", role: "admin", username: "alice" })
    );
    expect(response.url).toBe("https://router.example.com/dashboard");
  });

  it("callback resolves the link flow by storing the Discord id on the session user", async () => {
    mockDiscordHttp({ userId: "222" });
    cookieStoreWith({
      [discordModule.DISCORD_COOKIE_NAMES.state]: "s4",
      [discordModule.DISCORD_COOKIE_NAMES.verifier]: "v4",
      [discordModule.DISCORD_COOKIE_NAMES.link]: "u9",
    });
    mocks.getUserByDiscordId.mockResolvedValue(null);
    mocks.getUserById.mockResolvedValue({ id: "u9", isActive: true });
    mocks.setUserDiscordId.mockResolvedValue(true);

    const response = await callbackRoute.GET(callbackRequest({ code: "code", state: "s4" }));

    expect(mocks.setUserDiscordId).toHaveBeenCalledWith("u9", "222");
    expect(mocks.setDashboardAuthCookie).not.toHaveBeenCalled();
    expect(response.url).toBe("https://router.example.com/dashboard/profile?discord=linked");
  });

  it("callback refuses to link a Discord id owned by another user", async () => {
    mockDiscordHttp({ userId: "222" });
    cookieStoreWith({
      [discordModule.DISCORD_COOKIE_NAMES.state]: "s5",
      [discordModule.DISCORD_COOKIE_NAMES.verifier]: "v5",
      [discordModule.DISCORD_COOKIE_NAMES.link]: "u9",
    });
    mocks.getUserByDiscordId.mockResolvedValue({ id: "other" });
    mocks.getUserById.mockResolvedValue({ id: "u9", isActive: true });

    const response = await callbackRoute.GET(callbackRequest({ code: "code", state: "s5" }));

    expect(mocks.setUserDiscordId).not.toHaveBeenCalled();
    expect(response.url).toBe("https://router.example.com/dashboard/profile?discord=conflict");
  });

  it("unlink clears the Discord id of the session user", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue({ userId: "u1" });
    mocks.getUserById.mockResolvedValue({ id: "u1", isActive: true, discordId: "111" });
    mocks.setUserDiscordId.mockResolvedValue(true);

    const response = await unlinkRoute.POST();

    expect(mocks.setUserDiscordId).toHaveBeenCalledWith("u1", null);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { discordLinked: false }, message: "Discord account unlinked" });
  });

  it("unlink returns 404 when Discord is not configured", async () => {
    delete process.env.DISCORD_CLIENT_ID;
    const response = await unlinkRoute.POST();
    expect(response.status).toBe(404);
    expect(mocks.setUserDiscordId).not.toHaveBeenCalled();
  });

  it("link requires a session", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue(null);
    const response = await linkRoute.GET(new Request("https://router.example.com/api/auth/discord/link"));
    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
  });

  it("link marks the flow with the session user id", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue({ userId: "u7", role: "user" });
    const response = await linkRoute.GET(new Request("https://router.example.com/api/auth/discord/link", { headers: { host: "router.example.com", "x-forwarded-proto": "https" } }));
    expect(response.type).toBe("redirect");
    expect(String(response.url)).toContain("discord.com/api/oauth2/authorize");
    expect(mocks.cookieStore.values.get(discordModule.DISCORD_COOKIE_NAMES.link)).toBe("u7");
  });

  it("unlink requires a session", async () => {
    mocks.getDashboardAuthSession.mockResolvedValue(null);
    const response = await unlinkRoute.POST();
    expect(response.status).toBe(401);
    expect(mocks.setUserDiscordId).not.toHaveBeenCalled();
  });

  it("guard lets the discord auth routes through without a session", async () => {
    mocks.getSettings.mockResolvedValue({ requireLogin: true });
    mocks.validateApiKey.mockResolvedValue(false);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");

    for (const pathname of [
      "/api/auth/discord/start",
      "/api/auth/discord/callback",
      "/api/auth/discord/link",
      "/api/auth/discord/unlink",
      "/api/auth/discord/status",
    ]) {
      const response = await dashboardProxy(guardRequest(pathname));
      expect(response).toBe(mocks.next);
    }
  });

  it("discord config: env wins over stored settings", async () => {
    mocks.getSettings.mockResolvedValue({
      discordEnabled: true,
      discordClientId: "db-client",
      discordClientSecret: "db-secret",
      discordAdminIds: ["111111111111111111"],
    });
    const config = await discordModule.getDiscordConfig();
    expect(config.clientId).toBe(CLIENT_ID);
    expect(config.clientSecret).toBe(CLIENT_SECRET);
    expect(config.adminIds).toEqual([ADMIN_ID]);
    expect(config.env).toEqual({ clientId: true, clientSecret: true, adminIds: true });
  });

  it("discord config: stored settings used when env is empty", async () => {
    delete process.env.DISCORD_CLIENT_ID;
    delete process.env.DISCORD_CLIENT_SECRET;
    delete process.env.DISCORD_ADMIN_IDS;
    mocks.getSettings.mockResolvedValue({
      discordEnabled: true,
      discordClientId: "db-client",
      discordClientSecret: "db-secret",
      discordAdminIds: ["111111111111111111"],
    });
    const config = await discordModule.getDiscordConfig();
    expect(config.clientId).toBe("db-client");
    expect(config.clientSecret).toBe("db-secret");
    expect(config.adminIds).toEqual(["111111111111111111"]);
    expect(config.env).toEqual({ clientId: false, clientSecret: false, adminIds: false });
    expect(await discordModule.isDiscordConfigured()).toBe(true);
  });

  it("discord config: disabled without enabled flag or credentials", async () => {
    delete process.env.DISCORD_CLIENT_ID;
    delete process.env.DISCORD_CLIENT_SECRET;
    mocks.getSettings.mockResolvedValue({
      discordEnabled: false,
      discordClientId: "db-client",
      discordClientSecret: "db-secret",
    });
    expect(await discordModule.isDiscordConfigured()).toBe(false);
  });

  it("discord admin ids reject malformed values", async () => {
    expect(() => discordModule.normalizeDiscordAdminIds(["12345", "123456789012345678"])).toThrow(/Invalid Discord ID/);
    expect(() => discordModule.normalizeDiscordAdminIds(["12345678901234567890x"])).toThrow(/Invalid Discord ID/);
    expect(discordModule.normalizeDiscordAdminIds("123456789012345678, 123456789012345678, 223456789012345678")).toEqual([
      "123456789012345678",
      "223456789012345678",
    ]);
  });

  it("test route rejects non-admin sessions", async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const response = await testRoute.POST();
    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
  });

  it("test route checks client credentials for admins", async () => {
    mocks.requireAdmin.mockResolvedValue({ role: "admin" });
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ access_token: "client-token" }) }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await testRoute.POST();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://discord.com/api/oauth2/token");
    expect(String(init.body)).toContain("grant_type=client_credentials");
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });

  it("test route reports rejected credentials", async () => {
    mocks.requireAdmin.mockResolvedValue({ role: "admin" });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: "invalid_client" }) })));

    const response = await testRoute.POST();

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("invalid_client");
  });

  it("guard still blocks other auth subpaths", async () => {
    mocks.getSettings.mockResolvedValue({ requireLogin: true });
    mocks.validateApiKey.mockResolvedValue(false);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");

    const response = await dashboardProxy(guardRequest("/api/auth/discordx"));

    expect(response.status).toBe(401);
  });
});

function guardRequest(pathname) {
  return {
    method: "GET",
    nextUrl: { pathname, searchParams: new URL(`http://localhost${pathname}`).searchParams },
    headers: new Headers({ host: "router.example.com" }),
    cookies: { get: vi.fn(() => undefined) },
    url: `http://localhost${pathname}`,
  };
}
