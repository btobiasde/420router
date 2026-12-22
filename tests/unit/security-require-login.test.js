import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  jsonResponse: vi.fn((body, init) => ({ status: init?.status || 200, body })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  readSession: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: { json: mocks.jsonResponse },
}));
vi.mock("@/lib/localDb", () => ({ getSettings: mocks.getSettings, updateSettings: mocks.updateSettings }));
vi.mock("@/lib/network/outboundProxy", () => ({ applyOutboundProxyEnv: vi.fn() }));
vi.mock("open-sse/services/combo.js", () => ({ resetComboRotation: vi.fn() }));
vi.mock("@/lib/auth/dashboardSession", () => ({ verifyDashboardPassword: vi.fn() }));
vi.mock("@/lib/auth/currentUser", () => ({ readSession: mocks.readSession }));
vi.mock("@/lib/db/repos/usersRepo.js", () => ({ setUserPassword: vi.fn(), verifyUserPassword: vi.fn() }));
vi.mock("@/shared/services/claudeDiscordAlerts.js", () => ({
  configureClaudeDiscordAlerts: vi.fn(),
  sanitizeClaudeDiscordAlerts: vi.fn((v) => v),
}));

const { PATCH } = await import("../../src/app/api/settings/route.js");
const { loginRequired } = await import("../../src/dashboardGuard.js");

function patch(body) {
  return { json: async () => body };
}

const ENV_KEY = "ALLOW_DISABLE_LOGIN";
let saved;

beforeEach(() => {
  vi.clearAllMocks();
  saved = process.env[ENV_KEY];
  delete process.env[ENV_KEY];
  mocks.getSettings.mockResolvedValue({ requireLogin: true });
  mocks.updateSettings.mockImplementation(async (b) => ({ requireLogin: true, ...b }));
  mocks.readSession.mockResolvedValue(null);
});
afterEach(() => {
  if (saved === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = saved;
});

describe("requireLogin cannot be disabled remotely", () => {
  it("PATCH requireLogin=false answers 400 and does not persist it", async () => {
    const res = await PATCH(patch({ requireLogin: false }));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Login cannot be disabled");
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("PATCH requireLogin=false is allowed only with ALLOW_DISABLE_LOGIN=true", async () => {
    process.env[ENV_KEY] = "true";
    const res = await PATCH(patch({ requireLogin: false }));
    expect(res.status).toBe(200);
    expect(mocks.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ requireLogin: false }));
  });

  it("PATCH requireLogin=true still works", async () => {
    const res = await PATCH(patch({ requireLogin: true }));
    expect(res.status).toBe(200);
  });

  it("a stored requireLogin=false is treated as true without the env opt-in", () => {
    expect(loginRequired({ requireLogin: false })).toBe(true);
    expect(loginRequired({ requireLogin: true })).toBe(true);
    expect(loginRequired(null)).toBe(true);
    process.env[ENV_KEY] = "true";
    expect(loginRequired({ requireLogin: false })).toBe(false);
  });
});
