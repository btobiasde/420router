// A request the router rejects itself never reaches a provider. It still has to
// show up on the error page, once, without its key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ recorded: [], accessDenialForSecret: vi.fn(), requestLimitDenial: vi.fn() }));
vi.mock("next/server", () => ({
  NextResponse: { next: () => ({ status: 200 }), json: (body, init) => ({ status: init?.status || 200, body, headers: init?.headers }), redirect: vi.fn() },
}));
vi.mock("@/lib/localDb", () => ({ getSettings: async () => ({ requireApiKey: true }), validateApiKey: async () => true }));
vi.mock("@/shared/utils/machineId", () => ({ getConsistentMachineId: async () => "cli" }));
vi.mock("@/lib/auth/dashboardSession", () => ({ verifyDashboardAuthToken: async () => false, getDashboardAuthSession: async () => null }));
vi.mock("@/lib/db/repos/usersRepo.js", () => ({ getUserById: vi.fn() }));
vi.mock("@/lib/access/enforce.js", () => ({ accessDenialForSecret: mocks.accessDenialForSecret }));
vi.mock("@/lib/access/requestLimit.js", () => ({ requestLimitDenial: mocks.requestLimitDenial }));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ ROUTER_LIMIT_SOURCE: "Key limit", recordRequestError: (e) => { mocks.recorded.push(e); } }));

const { proxy } = await import("../../src/dashboardGuard.js");
const request = () => ({
  method: "POST", url: "http://localhost/v1/messages",
  nextUrl: { pathname: "/v1/messages", searchParams: new URLSearchParams() },
  headers: new Headers({ authorization: "Bearer sk-test" }), cookies: { get: () => undefined },
});

beforeEach(() => {
  mocks.recorded.length = 0;
  mocks.accessDenialForSecret.mockResolvedValue(null);
  mocks.requestLimitDenial.mockResolvedValue(null);
});

describe("requests rejected by a key limit", () => {
  it("records the per-minute limit", async () => {
    mocks.requestLimitDenial.mockResolvedValue({ status: 429, retryAfter: 12, message: "Request limit reached (20 per minute). Retry after 12s." });
    const res = await proxy(request());
    expect(res).toMatchObject({ status: 429, headers: { "Retry-After": "12" } });
    expect(mocks.recorded).toEqual([expect.objectContaining({ provider: "Key limit", apiKey: "sk-test", status: 429, message: "Request limit reached (20 per minute). Retry after 12s." })]);
  });

  it("records spend limits and locked accounts once", async () => {
    mocks.accessDenialForSecret.mockResolvedValue({ status: 403, message: "Account disabled" });
    expect((await proxy(request())).status).toBe(403);
    expect(mocks.recorded).toHaveLength(1);
    expect(mocks.recorded[0].status).toBe(403);
  });

  it("records nothing for an admitted request", async () => {
    expect((await proxy(request())).status).toBe(200);
    expect(mocks.recorded).toHaveLength(0);
  });
});
