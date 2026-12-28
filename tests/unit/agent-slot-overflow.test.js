// Plan key with agent slots first, pay-as-you-go key behind it: a full plan
// hands the request on at once and never locks the plan account.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ connections: [], update: null }));
mocks.update = vi.fn();
vi.mock("@/lib/localDb", () => ({
  getProviderConnections: vi.fn(async () => mocks.connections),
  getProviderConnectionById: vi.fn(), updateProviderConnection: mocks.update, validateApiKey: vi.fn(),
  getSettings: vi.fn(async () => ({})), getProxyPools: vi.fn(async () => []),
}));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: vi.fn(async () => ({})), pickProxyPoolId: vi.fn() }));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

const { getProviderCredentials, markAccountUnavailable } = await import("../../src/sse/services/auth.js");
const { trackPendingRequest } = await import("../../src/lib/db/repos/usageRepo.js");
const { DefaultExecutor } = await import("../../open-sse/executors/default.js");

const PROVIDER = "openai-compatible-chat-slots";
const SLOTS = 4;
const BUSY = '[429]: {"error":{"message":"Every agent your Plus plan runs at once is busy","code":"plan_slots_busy"}}';
const account = (id, maxAgents) => ({ id, name: id, provider: PROVIDER, isActive: true, authType: "apikey", apiKey: "k", providerSpecificData: { maxAgents } });
const pick = (options = {}, exclude = null) => getProviderCredentials(PROVIDER, exclude, "m", options);
const run = (id, count) => { for (let i = 0; i < count; i += 1) trackPendingRequest("m", PROVIDER, id, true); };

beforeEach(() => {
  mocks.connections = [account("plan", SLOTS), account("payg")];
  mocks.update.mockClear();
  for (const id of ["plan", "plan2", "payg"]) delete global._pendingRequests.byAccount[id];
});

describe("account selection", () => {
  it("fills the plan first and refuses to queue there", async () => {
    run("plan", SLOTS - 1);
    expect(await pick()).toMatchObject({ connectionId: "plan", noSlotWait: true });
  });

  it("sends everything above the plan slots to the pay-as-you-go key", async () => {
    run("plan", SLOTS);
    run("payg", 20);
    expect(await pick()).toMatchObject({ connectionId: "payg", noSlotWait: false });
  });

  it("moves on when the plan refused the request", async () => {
    expect(await pick({}, new Set(["plan"]))).toMatchObject({ connectionId: "payg", noSlotWait: false });
  });

  it("queues on the plan when no other account can take the request", async () => {
    mocks.connections = [account("plan", SLOTS)];
    expect((await pick()).noSlotWait).toBe(false);
    run("plan", SLOTS);
    expect(await pick()).toMatchObject({ connectionId: "plan", noSlotWait: false });
    mocks.connections = [account("plan", SLOTS), account("plan2", SLOTS)];
    run("plan2", SLOTS);
    expect((await pick()).noSlotWait).toBe(false);
  });

  it("brings a conversation back from the pay-as-you-go key once a slot is free", async () => {
    run("plan", SLOTS);
    expect((await pick({ warmConnectionId: "payg" })).connectionId).toBe("payg");
    trackPendingRequest("m", PROVIDER, "plan", false);
    expect((await pick({ warmConnectionId: "payg" })).connectionId).toBe("plan");
  });

  it("keeps a conversation on its own plan account", async () => {
    mocks.connections = [account("plan", SLOTS), account("plan2", SLOTS), account("payg")];
    expect((await pick({ warmConnectionId: "plan2" })).connectionId).toBe("plan2");
  });
});

describe("markAccountUnavailable", () => {
  it("does not lock a plan whose slots are busy", async () => {
    expect(await markAccountUnavailable("plan", 429, BUSY, PROVIDER, "m")).toEqual({ shouldFallback: true, cooldownMs: 0 });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("still locks on any other rate limit", async () => {
    const result = await markAccountUnavailable("plan", 429, "too many requests", PROVIDER, "m");
    expect(result.cooldownMs).toBeGreaterThan(0);
    expect(mocks.update).toHaveBeenCalled();
  });
});

describe("X-Wait-For-Slot", () => {
  const headers = (extra) => new DefaultExecutor(PROVIDER).buildHeaders({ apiKey: "k", ...extra }, true, "https://api.openscale.so/v1/chat/completions", "m");

  it("is only sent when another account is ready", () => {
    expect(headers({ noSlotWait: true })["X-Wait-For-Slot"]).toBe("false");
    expect(headers({ noSlotWait: false })).not.toHaveProperty("X-Wait-For-Slot");
    expect(headers({})).not.toHaveProperty("X-Wait-For-Slot");
  });
});
