import { describe, it, expect, vi, beforeEach } from "vitest";

// Every open sessions tab polls /api/sessions every 5 s; building the payload
// for up to 2000 sessions per request showed up as router CPU under load.
const listSessions = vi.fn();
const getProviderConnections = vi.fn();
const getProviderNodes = vi.fn();

vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: async () => true }));
vi.mock("@/lib/db/repos/sessionsRepo.js", () => ({ ensureSessionStore: async () => {} }));
vi.mock("@/lib/db/repos/connectionsRepo.js", () => ({ getProviderConnections: (...args) => getProviderConnections(...args) }));
vi.mock("@/lib/db/repos/nodesRepo.js", () => ({ getProviderNodes: (...args) => getProviderNodes(...args) }));
vi.mock("open-sse/services/liveSessions.js", () => ({
  listSessions: (...args) => listSessions(...args),
  listInstructions: () => [],
  drainStatus: () => ({ draining: false }),
  summarizeTimings: (t) => ({ count: (t || []).length }),
}));
vi.mock("open-sse/services/routerHealth.js", () => ({ getRouterHealth: () => ({ cpuPct: 1 }) }));
vi.mock("open-sse/providers/pricing.js", () => ({ getPricingForModel: () => null, calculateCostFromTokens: () => 0 }));

const now = Date.now();
const session = (id, lastSeenAt, timings = []) => ({
  id, lastSeenAt, inFlight: 0, promptTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, timings,
});

beforeEach(() => {
  vi.resetModules();
  delete globalThis.__sessionsRouteCache;
  listSessions.mockReset();
  getProviderConnections.mockReset().mockResolvedValue([]);
  getProviderNodes.mockReset().mockResolvedValue([]);
});

async function get(url = "http://x/api/sessions") {
  const { GET } = await import("../../src/app/api/sessions/route.js");
  const res = await GET(new Request(url));
  return res.json();
}

describe("/api/sessions cache", () => {
  it("builds the session list once per cache window", async () => {
    listSessions.mockReturnValue([session("a", now)]);
    await Promise.all([get(), get()]);
    await get();
    expect(listSessions).toHaveBeenCalledTimes(1);
    expect(getProviderConnections).toHaveBeenCalledTimes(1);
    expect(getProviderNodes).toHaveBeenCalledTimes(1);
  });

  it("filters short helper sessions before it counts pages", async () => {
    listSessions.mockReturnValue([{ ...session("title", now), messages: 1 }, { ...session("chat", now - 1), messages: 12 }, session("unknown", now - 2)]);
    const { data } = await get("http://x/api/sessions?minMessages=3&pageSize=1");
    expect(data.sessions.map((s) => s.id)).toEqual(["chat"]);
    expect(data.pagination.total).toBe(1);
    expect((await get("http://x/api/sessions?minMessages=-1")).data.pagination.total).toBe(3);
  });

  it("caches active and all-sessions views separately", async () => {
    listSessions.mockReturnValue([session("a", now)]);
    await get();
    await get("http://x/api/sessions?inactive=1");
    expect(listSessions).toHaveBeenCalledTimes(2);
    expect(listSessions.mock.calls[1][0]).toEqual({ includeInactive: true });
  });

  it("returns sorted accounts with connection labels, provider names and no credentials", async () => {
    getProviderConnections.mockResolvedValue([
      { id: "named", name: "Custom account", email: "unused@example.com", provider: "custom-node", apiKey: "secret-key" },
      { id: "email", email: "account@example.com", provider: "claude", accessToken: "secret-token" },
    ]);
    getProviderNodes.mockResolvedValue([{ id: "custom-node", name: "Custom Provider" }]);
    listSessions.mockReturnValue([{
      ...session("a", now),
      connectionId: "named",
      connections: {
        email: { provider: "claude", requests: 2, lastAt: now - 1 },
        "deleted-connection": { provider: "unknown-node", requests: 1, lastAt: now - 2 },
        named: { provider: "custom-node", requests: 3, lastAt: now },
      },
    }]);
    const { getProviderByAlias } = await import("../../src/shared/constants/providers.js");
    const json = await get();
    expect(json.success).toBe(true);
    expect(json.data.sessions[0].accounts).toEqual([
      { id: "named", name: "Custom account", provider: "Custom Provider", requests: 3, lastAt: now, current: true },
      { id: "email", name: "account@example.com", provider: getProviderByAlias("claude").name, requests: 2, lastAt: now - 1, current: false },
      { id: "deleted-connection", name: "deleted-", provider: "unknown-node", requests: 1, lastAt: now - 2, current: false },
    ]);
    expect(json.data.sessions[0].connections).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain("secret-");
  });

  it("falls back to the last connection of an old session and handles missing accounts", async () => {
    getProviderConnections.mockResolvedValue([{ id: "old", name: "Old account", provider: "custom-node" }]);
    getProviderNodes.mockResolvedValue([{ id: "custom-node", name: "Custom Provider" }]);
    listSessions.mockReturnValue([
      { ...session("old", now), connectionId: "old", provider: "custom-node", requests: 7 },
      { ...session("empty", now), connections: {} },
    ]);
    const json = await get();
    expect(json.success).toBe(true);
    expect(json.data.sessions[0].accounts).toEqual([
      { id: "old", name: "Old account", provider: "Custom Provider", requests: 7, lastAt: now, current: true },
    ]);
    expect(json.data.sessions[1].accounts).toEqual([]);
  });

  it("counts only last-hour timings for the router summary", async () => {
    listSessions.mockReturnValue([
      session("fresh", now, [{ at: now - 1000 }, { at: now - 2 * 60 * 60 * 1000 }]),
      session("old", now - 3 * 60 * 60 * 1000, [{ at: now - 3 * 60 * 60 * 1000 }]),
    ]);
    const json = await get();
    expect(json.success).toBe(true);
    expect(json.data.router.lastHour.count).toBe(1);
    expect(json.data.sessions).toHaveLength(2);
    expect(json.data.sessions[0].timings).toBeUndefined();
  });

  it("filters, sorts and pages on the server and keeps totals over all sessions", async () => {
    listSessions.mockReturnValue(Array.from({ length: 60 }, (_, i) => ({
      ...session(`s${i}`, now - i, []),
      status: i < 3 ? "running" : "idle",
      requests: i,
      apiKeyId: i % 2 ? "k1" : null,
      apiKeyName: i % 2 ? "Team" : null,
      contextTokens: i === 5 ? 500000 : 10,
    })));
    const first = await get("http://x/api/sessions?sort=requests&pageSize=25");
    expect(first.data.sessions.map((s) => s.requests).slice(0, 3)).toEqual([59, 58, 57]);
    expect(first.data.sessions).toHaveLength(25);
    expect(first.data.pagination).toEqual({ page: 1, pageSize: 25, total: 60 });
    expect(first.data.totals).toEqual({ sessions: 60, active: 60, running: 3, largeContext: 1 });
    expect(first.data.keys).toEqual([{ id: "none", name: "No key" }, { id: "k1", name: "Team" }]);

    const beyond = await get("http://x/api/sessions?page=99&pageSize=25");
    expect(beyond.data.pagination.page).toBe(3);
    expect(beyond.data.sessions).toHaveLength(10);

    const filtered = await get("http://x/api/sessions?running=1&key=k1&q=TEAM");
    expect(filtered.data.sessions.map((s) => s.id)).toEqual(["s1"]);
    expect(listSessions).toHaveBeenCalledTimes(1);
  });

  it("ignores invalid paging and sort parameters", async () => {
    listSessions.mockReturnValue([session("a", now - 1), session("b", now)]);
    const json = await get("http://x/api/sessions?sort=constructor&page=-1&pageSize=abc");
    expect(json.data.sessions.map((s) => s.id)).toEqual(["b", "a"]);
    expect(json.data.pagination.pageSize).toBe(25);
  });
});
