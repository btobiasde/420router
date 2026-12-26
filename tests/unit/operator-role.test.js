// Operator role: allowlist over every existing route, storage that fails closed
// for older versions, and input limits when an operator adds a provider.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

const state = vi.hoisted(() => ({ session: null }));

vi.mock("bcryptjs", () => {
  const hash = async (pw) => `hash:${pw}`;
  const hashSync = (pw) => `hash:${pw}`;
  const compare = async (pw, hashed) => hashed === `hash:${pw}`;
  return { default: { hash, hashSync, compare }, hash, hashSync, compare };
});
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ status: init?.status || 200, body }),
    next: () => ({ status: 200, next: true }),
    redirect: (url) => ({ status: 307, url: String(url) }),
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name) => (name === "auth_token" && state.session ? { value: "tok" } : undefined) }),
}));
vi.mock("@/lib/auth/dashboardSession", () => ({
  getDashboardAuthSession: async (token) => (token ? state.session : null),
  verifyDashboardAuthToken: async (token) => !!token && !!state.session,
  verifyDashboardPassword: async () => false,
}));
vi.mock("node:dns", () => {
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const api = { promises: { lookup }, lookup: (h, o, cb) => (cb || o)(null, "93.184.216.34", 4) };
  return { default: api, ...api };
});

vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

const API_ROOT = path.resolve(__dirname, "../../src/app/api");
const { operatorApiAllowed, operatorPageAllowed } = await import("../../src/lib/auth/operatorPolicy.js");
const { operatorConnectionInput } = await import("../../src/lib/auth/operatorProviders.js");

function allRoutes(dir = API_ROOT, prefix = "/api") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return allRoutes(path.join(dir, entry.name), `${prefix}/${entry.name}`);
    if (entry.name !== "route.js") return [];
    const source = fs.readFileSync(path.join(dir, entry.name), "utf8");
    return ["GET", "POST", "PUT", "PATCH", "DELETE"]
      .filter((method) => new RegExp(`export\\s+(?:async\\s+function|function|const)\\s+${method}\\b|export\\s*\\{[^}]*\\b${method}\\b`).test(source))
      .map((method) => `${method} ${prefix}`);
  });
}

describe("operator allowlist", () => {
  it("opens exactly the intended routes out of all existing ones", () => {
    const open = allRoutes().filter((entry) => {
      const [method, route] = entry.split(" ");
      if (route.startsWith("/api/v1") || route.startsWith("/api/oauth/[provider]")) return false;
      return operatorApiAllowed(route.replace(/\[(?:\.\.\.)?[^\]]+\]/g, "x1"), method);
    });
    expect(open.sort()).toEqual([
      "GET /api/auth/status",
      "GET /api/combos",
      "GET /api/combos/[id]",
      "GET /api/hybrid-cls/insights",
      "GET /api/insights",
      "GET /api/insights/limits",
      "GET /api/me",
      "GET /api/models",
      "GET /api/models/alias",
      "GET /api/models/availability",
      "GET /api/models/custom",
      "GET /api/models/disabled",
      "GET /api/provider-nodes",
      "GET /api/providers",
      "GET /api/providers/[id]",
      "GET /api/providers/[id]/models",
      "GET /api/providers/client",
      "GET /api/providers/kilo/free-models",
      "GET /api/providers/suggested-models",
      "GET /api/usage/chart",
      "GET /api/usage/errors",
      "GET /api/usage/logs",
      "GET /api/usage/providers",
      "GET /api/usage/providers-insights",
      "GET /api/usage/request-details",
      "GET /api/usage/request-logs",
      "GET /api/usage/stats",
      "GET /api/usage/stream",
      "GET /api/usage/[connectionId]",
      "POST /api/auth/login",
      "POST /api/auth/logout",
      "POST /api/me/password",
      "POST /api/provider-nodes",
      "POST /api/provider-nodes/validate",
      "POST /api/providers",
      "POST /api/providers/[id]/test",
      "POST /api/providers/validate",
    ].sort());
  });

  it("allows the sign-in flows but no import, lease or caller-supplied server", () => {
    expect(operatorApiAllowed("/api/oauth/claude/authorize", "GET")).toBe(true);
    expect(operatorApiAllowed("/api/oauth/codex/exchange", "POST")).toBe(true);
    expect(operatorApiAllowed("/api/oauth/github/device-code", "GET")).toBe(true);
    for (const [method, route] of [
      ["GET", "/api/oauth/gitlab/authorize"], ["POST", "/api/oauth/gitlab/exchange"], ["POST", "/api/oauth/trae/exchange"],
      ["POST", "/api/oauth/codex/bulk-import"], ["GET", "/api/oauth/cursor/auto-import"], ["POST", "/api/oauth/minimax-code/lease-connect"],
      ["POST", "/api/oauth/codebuddy/quota-cookie"], ["DELETE", "/api/oauth/claude/exchange"],
    ]) expect(operatorApiAllowed(route, method), `${method} ${route}`).toBe(false);
  });

  it("does not open longer paths or other pages", () => {
    expect(operatorApiAllowed("/api/providers/x1/schedule", "GET")).toBe(false);
    expect(operatorApiAllowed("/api/providers/../settings", "GET")).toBe(false);
    expect(operatorApiAllowed("/api/settings", "GET")).toBe(false);
    // Read-only quota for a single account is open, but its reset sub-routes and writes are not.
    expect(operatorApiAllowed("/api/usage/x1", "GET")).toBe(true);
    expect(operatorApiAllowed("/api/usage/x1", "POST")).toBe(false);
    expect(operatorApiAllowed("/api/usage/x1/claude-reset", "POST")).toBe(false);
    expect(operatorApiAllowed("/api/usage/x1/codex-reset-credits", "POST")).toBe(false);
    expect(operatorApiAllowed("/api/usage/stats", "GET")).toBe(true);
    for (const page of ["usage", "combos", "providers", "providers/claude", "limits", "account"]) expect(operatorPageAllowed(`/dashboard/${page}`)).toBe(true);
    for (const page of ["", "endpoint", "access", "profile", "token-saver", "settings/pricing", "sessions", "live", "usagex", "limitsx"]) expect(operatorPageAllowed(`/dashboard/${page}`)).toBe(false);
  });
});

describe("operator input when adding an account", () => {
  it("drops overwrite, priority, proxy and id", () => {
    const { body } = operatorConnectionInput({
      provider: "openrouter", apiKey: "k", name: "New", id: "x", allowOverwrite: true, overwrite: true, priority: 1, globalPriority: 1,
      connectionProxyEnabled: true, connectionProxyUrl: "http://evil", proxyPoolId: "p", testStatus: "active",
    });
    expect(body).toEqual({ provider: "openrouter", apiKey: "k", name: "New", displayName: undefined, defaultModel: undefined, providerSpecificData: undefined, allowOverwrite: false });
  });

  it("rejects every way to name another server", () => {
    for (const extra of [
      { providerSpecificData: { baseUrl: "https://evil.example" } }, { providerSpecificData: { nested: { azureEndpoint: "x" } } },
      { providerSpecificData: { domain: "evil.example" } }, { providerSpecificData: { region: "evil.example/#" } },
      { providerSpecificData: { anything: "//evil.example" } }, { baseUrl: "http://10.0.0.1" }, { provider: "ollama-local" },
    ]) expect(operatorConnectionInput({ provider: "openrouter", apiKey: "k", ...extra }).error, JSON.stringify(extra)).toBeTruthy();
    expect(operatorConnectionInput({ provider: "bedrock", apiKey: "k", providerSpecificData: { region: "eu-central-1" } }).error).toBeUndefined();
    expect(operatorConnectionInput({ provider: "cloudflare-ai", apiKey: "k", providerSpecificData: { accountId: "abc123" } }).error).toBeUndefined();
  });
});

describe("operator with a real database", () => {
  let dir, db, users, userAdmin, guard, current, connections, nodes, providersRoute, nodesRoute, keysRoute, keyRoute, errorsRoute;
  const post = (body) => ({ json: async () => body, headers: new Headers(), url: "http://localhost/x" });
  const guarded = (pathname, method = "GET") => guard.proxy({
    method, url: `http://localhost${pathname}`, headers: new Headers(),
    nextUrl: { pathname, searchParams: new URLSearchParams() },
    cookies: { get: () => (state.session ? { value: "tok" } : undefined) },
  });
  const login = (user) => { state.session = { authenticated: true, userId: user.id, role: user.role, username: user.username, sv: user.sessionVersion || 0 }; };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "9r-operator-"));
    process.env.DATA_DIR = dir;
    delete global._dbAdapter;
    db = await (await import("../../src/lib/db/driver.js")).getAdapter();
    users = await import("../../src/lib/db/repos/usersRepo.js");
    userAdmin = await import("../../src/lib/access/userAdmin.js");
    guard = await import("../../src/dashboardGuard.js");
    current = await import("../../src/lib/auth/currentUser.js");
    connections = await import("../../src/lib/db/repos/connectionsRepo.js");
    nodes = await import("../../src/lib/db/repos/nodesRepo.js");
    providersRoute = await import("../../src/app/api/providers/route.js");
    nodesRoute = await import("../../src/app/api/provider-nodes/route.js");
    keysRoute = await import("../../src/app/api/keys/route.js");
    keyRoute = await import("../../src/app/api/keys/[id]/route.js");
    errorsRoute = await import("../../src/app/api/usage/errors/route.js");
  }, 60000);

  afterAll(() => {
    try { global._dbAdapter?.instance?.close?.(); } catch {}
    delete global._dbAdapter;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let operator;
  beforeEach(async () => {
    state.session = null;
    for (const table of ["users", "providerConnections", "providerNodes", "apiKeys"]) db.run(`DELETE FROM ${table}`);
    const made = await userAdmin.createManagedUser({ username: "helper", role: "operator", password: "secret123" });
    operator = await users.getUserById(made.user.id);
  });

  it("stores the role so that an older version sees a plain user", async () => {
    expect(operator.role).toBe("operator");
    expect(db.get(`SELECT role, operator FROM users WHERE id = ?`, [operator.id])).toMatchObject({ role: "user", operator: 1 });
    await expect(userAdmin.createManagedUser({ username: "nopw", role: "operator" })).rejects.toThrow("Password is required");
  });

  it("keeps the role on other edits and ends sessions when it changes", async () => {
    await userAdmin.updateManagedUser(operator.id, { displayName: "Helper" });
    expect((await users.getUserById(operator.id)).role).toBe("operator");
    login(operator);
    expect((await current.readSession()).role).toBe("operator");
    await userAdmin.updateManagedUser(operator.id, { role: "user" });
    expect((await users.getUserById(operator.id)).role).toBe("user");
    expect(await current.readSession()).toBeNull();
  });

  it("is never an admin, not even with a forged or unknown role claim", async () => {
    login(operator);
    expect(await current.requireAdmin()).toBeNull();
    state.session.role = "admin";
    expect(await current.requireAdmin()).toBeNull();
    expect((await guarded("/api/settings")).status).toBe(403);
    db.run(`UPDATE users SET role = 'something', operator = 0 WHERE id = ?`, [operator.id]);
    expect(await current.requireAdmin()).toBeNull();
    expect((await guarded("/api/settings")).status).toBe(403);
    state.session = { authenticated: true, role: "operator" };
    expect(await current.readSession()).toBeNull();
    expect((await guarded("/api/usage/stats")).status).toBe(401);
  });

  it("passes and blocks in the guard", async () => {
    login(operator);
    expect((await guarded("/api/usage/stats")).next).toBe(true);
    expect((await guarded("/api/providers", "POST")).next).toBe(true);
    for (const [method, route] of [
      ["DELETE", "/api/providers/c1"], ["PUT", "/api/providers/c1"], ["DELETE", "/api/provider-nodes/n1"], ["PATCH", "/api/settings"],
      ["GET", "/api/settings"], ["POST", "/api/keys"], ["GET", "/api/keys"], ["POST", "/api/combos"], ["DELETE", "/api/combos/c1"],
      ["GET", "/api/access/share-links"], ["GET", "/api/settings/database"], ["POST", "/api/shutdown"],
    ]) expect((await guarded(route, method)).status, `${method} ${route}`).toBe(403);
    expect((await guarded("/dashboard/usage")).next).toBe(true);
    expect((await guarded("/dashboard/profile")).url).toBe("http://localhost/dashboard/usage");
  });

  it("gets 403 from the key handlers themselves", async () => {
    login(operator);
    const ctx = { params: Promise.resolve({ id: "k1" }) };
    expect((await keysRoute.GET()).status).toBe(403);
    expect((await keysRoute.POST(post({ name: "x" }))).status).toBe(403);
    expect((await keyRoute.GET(post({}), ctx)).status).toBe(403);
    expect((await keyRoute.PUT(post({}), ctx)).status).toBe(403);
    expect((await keyRoute.DELETE(post({}), ctx)).status).toBe(403);
  });

  it("adds an account behind the existing ones and cannot replace one", async () => {
    await connections.createProviderConnection({ provider: "openrouter", authType: "apikey", name: "Main", apiKey: "old", priority: 1,
      providerSpecificData: { connectionProxyUrl: "http://user:pw@proxy" } });
    login(operator);
    const added = await providersRoute.POST(post({ provider: "openrouter", apiKey: "new", name: "Second", priority: 1 }));
    expect(added.status).toBe(201);
    const list = await connections.getProviderConnections({ provider: "openrouter" });
    expect(list.find((c) => c.name === "Second").priority).toBe(2);
    expect(list.find((c) => c.name === "Main").priority).toBe(1);

    const clash = await providersRoute.POST(post({ provider: "openrouter", apiKey: "steal", name: "Main", id: "x", allowOverwrite: true }));
    expect(clash.status).toBe(409);
    expect((await connections.getProviderConnections({ provider: "openrouter" })).find((c) => c.name === "Main").apiKey).toBe("old");

    const body = JSON.stringify((await providersRoute.GET()).body);
    expect(body).toContain("Second");
    expect(body).not.toContain("user:pw");
    expect(body).not.toContain("\"apiKey\"");
  });

  it("cannot take over a prefix or point a node at an internal address", async () => {
    await nodes.createProviderNode({ id: "openai-compatible-chat-1", type: "openai-compatible", name: "OS", prefix: "os", apiType: "chat", baseUrl: "https://a.example/v1" });
    login(operator);
    const node = (extra) => nodesRoute.POST(post({ name: "Mine", prefix: "mine", apiType: "chat", baseUrl: "https://api.example.com/v1", ...extra }));
    expect((await node({ prefix: " OS " })).status).toBe(400);
    expect((await node({ baseUrl: "http://127.0.0.1:20128/v1" })).status).toBe(400);
    expect((await node({ baseUrl: "http://169.254.169.254/latest" })).status).toBe(400);
    expect((await node({})).status).toBe(201);
  });

  it("reads usage reports, a plain user does not", async () => {
    login(operator);
    expect((await errorsRoute.GET({ url: "http://localhost/api/usage/errors" })).status).toBe(200);
    const made = await userAdmin.createManagedUser({ username: "plain", role: "user", password: "secret123" });
    login(await users.getUserById(made.user.id));
    expect((await errorsRoute.GET({ url: "http://localhost/api/usage/errors" })).status).toBe(403);
  });
});
