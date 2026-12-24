import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  ensureKeepAlive: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  normalizeKeepAliveSettings: vi.fn(),
  keepAliveStatus: vi.fn(),
  pingNow: vi.fn(),
  keepWarm: vi.fn(),
  stopKeepAlive: vi.fn(),
  resumeKeepAlive: vi.fn(),
}));

vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/keepAlive/setup.js", () => ({ ensureKeepAlive: mocks.ensureKeepAlive }));
vi.mock("@/lib/localDb", () => ({ getSettings: mocks.getSettings, updateSettings: mocks.updateSettings }));
vi.mock("open-sse/services/cacheKeepAlive.js", () => ({
  normalizeKeepAliveSettings: mocks.normalizeKeepAliveSettings,
  keepAliveStatus: mocks.keepAliveStatus,
  pingNow: mocks.pingNow,
  keepWarm: mocks.keepWarm,
  stopKeepAlive: mocks.stopKeepAlive,
  resumeKeepAlive: mocks.resumeKeepAlive,
}));

import { GET, POST } from "../../src/app/api/keepalive/route.js";

const STATUS = { settings: { enabled: true }, paused: null, stats: { pings: 2 }, conversations: [], log: [] };
const CURRENT = { enabled: false, idleMinutes: 55, maxPings: 1 };

const get = () => GET(new Request("http://localhost/api/keepalive"));
const post = (body) =>
  POST(
    new Request("http://localhost/api/keepalive", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.requireAdmin.mockResolvedValue({ role: "admin" });
  mocks.getSettings.mockResolvedValue({ keepAlive: { ...CURRENT } });
  mocks.normalizeKeepAliveSettings.mockImplementation((raw) => raw);
  mocks.keepAliveStatus.mockResolvedValue(STATUS);
  mocks.pingNow.mockResolvedValue({ result: "hit" });
  mocks.keepWarm.mockReturnValue(1);
  mocks.stopKeepAlive.mockReturnValue(1);
});

describe("/api/keepalive", () => {
  it("GET returns 403 without an admin", async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const res = await get();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, data: null, message: "Forbidden" });
    expect(mocks.keepAliveStatus).not.toHaveBeenCalled();
  });

  it("GET returns 200 with the status", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: STATUS, message: "" });
    expect(mocks.ensureKeepAlive).toHaveBeenCalledTimes(1);
  });

  it("POST settings saves the merged normalized settings", async () => {
    const res = await post({ action: "settings", settings: { enabled: true, maxPings: 2 } });
    expect(res.status).toBe(200);
    const merged = { enabled: true, idleMinutes: 55, maxPings: 2 };
    expect(mocks.normalizeKeepAliveSettings).toHaveBeenCalledWith(merged);
    expect(mocks.updateSettings).toHaveBeenCalledWith({ keepAlive: merged });
    expect(await res.json()).toEqual({ success: true, data: STATUS, message: "" });
  });

  it("POST ping calls pingNow with the key", async () => {
    const res = await post({ action: "ping", key: "s1|c1" });
    expect(res.status).toBe(200);
    expect(mocks.pingNow).toHaveBeenCalledWith("s1|c1");
    expect(await res.json()).toEqual({ success: true, data: { result: { result: "hit" }, status: STATUS }, message: "" });
  });

  it("POST keepWarm passes the hours", async () => {
    const res = await post({ action: "keepWarm", key: "s1", hours: 4 });
    expect(res.status).toBe(200);
    expect(mocks.keepWarm).toHaveBeenCalledWith("s1", 4);
    expect(await res.json()).toEqual({ success: true, data: STATUS, message: "" });
  });

  it("POST stop defaults stopped to true", async () => {
    const res = await post({ action: "stop", key: "s1" });
    expect(res.status).toBe(200);
    expect(mocks.stopKeepAlive).toHaveBeenCalledWith("s1", true);
    expect(await res.json()).toEqual({ success: true, data: STATUS, message: "" });
  });

  it("POST resume calls resumeKeepAlive", async () => {
    const res = await post({ action: "resume" });
    expect(res.status).toBe(200);
    expect(mocks.resumeKeepAlive).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({ success: true, data: STATUS, message: "" });
  });

  it("POST rejects an unknown action", async () => {
    const res = await post({ action: "bogus" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, data: null, message: "Invalid request" });
    expect(mocks.pingNow).not.toHaveBeenCalled();
    expect(mocks.keepAliveStatus).not.toHaveBeenCalled();
  });

  it("POST ping without a key is rejected", async () => {
    const res = await post({ action: "ping" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, data: null, message: "Invalid request" });
    expect(mocks.pingNow).not.toHaveBeenCalled();
  });
});
