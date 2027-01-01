// Daily allowance of an API Volta plan, read from the request log of the key.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rows: [], fetch: null }));
vi.mock("@/lib/db/driver.js", () => ({ getAdapter: async () => ({ get: () => undefined, all: () => mocks.rows }) }));
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: (...args) => mocks.fetch(...args) }));

const { withRunways } = await import("../../src/lib/runway.js");
const { getCompatibleUsage, reportsUsage } = await import("../../open-sse/services/usage/compatible.js");

const MINUTE = 60000, HOUR = 60 * MINUTE;
const NOW = Date.parse("2027-01-02T10:00:00Z");
const RESET = "2027-01-03T00:00:00.000Z";

// Shapes as answered on 2027-01-01.
const token = (used) => ({ body: { code: true, data: { expires_at: 0, model_limits: {}, model_limits_enabled: false, name: "Plan", object: "token_usage", total_available: -used, total_granted: 0, total_used: used, unlimited_quota: true }, message: "ok" } });
const entry = (time, quota) => ({ id: 1, created_at: Date.parse(time) / 1000, type: 2, token_name: "Plan", model_name: "DeepSeek-V4.1-Flash", quota, prompt_tokens: 231, completion_tokens: 32, other: JSON.stringify({ billing_source: "subscription", commercial_subscription_micro_u: quota }) });
const log = (...entries) => ({ body: { data: entries, message: "", success: true } });
const answers = (tokenAnswer, logAnswer) => mocks.fetch.mockImplementation(async (url) => {
  const { status = 200, body, html } = url.endsWith("/log/token") ? logAnswer : tokenAnswer;
  return { ok: status === 200, status, json: async () => { if (html) throw new SyntaxError("Unexpected token <"); return body; } };
});

let solo;
let keys = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.rows = [];
  mocks.fetch = vi.fn();
  // Readings are kept per key.
  solo = { provider: "openai-compatible-chat-3", apiKey: `k${++keys}`, providerSpecificData: { baseUrl: "https://app.apivolta.com/v1", nodeName: "API Volta", maxAgents: 1 } };
});
afterEach(() => vi.useRealTimers());

describe("API Volta plan", () => {
  it("is read for plan keys of this host only", () => {
    expect(reportsUsage(solo)).toBe(true);
    expect(reportsUsage({ ...solo, providerSpecificData: { baseUrl: "https://app.apivolta.com.evil.test/v1" } })).toBe(false);
  });

  it("counts the requests since midnight UTC, not the total of the key", async () => {
    answers(token(115e6), log(entry("2027-01-02T09:00:00Z", 2.5e6), entry("2027-01-02T00:00:00Z", 0.5e6), entry("2027-01-01T23:59:59Z", 112e6)));
    expect(await getCompatibleUsage(solo)).toEqual({ plan: "API Volta Solo", quotas: { Daily: { used: 3, total: 100, remainingPercentage: 97, unit: "U", resetAt: RESET, windowSeconds: 86400 } } });
    expect(mocks.fetch.mock.calls.map(([url, options]) => [url, options.headers.Authorization])).toEqual([
      ["https://app.apivolta.com/api/usage/token/", `Bearer ${solo.apiKey}`], ["https://app.apivolta.com/api/log/token", `Bearer ${solo.apiKey}`],
    ]);
  });

  it("knows the first day of a key, an unused day and a used up day", async () => {
    answers(token(15040363), log(entry("2027-01-02T07:38:49Z", 3674), entry("2027-01-02T07:38:02Z", 15036689)));
    expect((await getCompatibleUsage(solo)).quotas.Daily.used).toBe(15.040363);
    answers(token(40e6), log(entry("2027-01-01T20:00:00Z", 40e6)));
    expect((await getCompatibleUsage({ ...solo, apiKey: "unused" })).quotas.Daily).toMatchObject({ used: 0, remainingPercentage: 100 });
    answers(token(101e6), log(entry("2027-01-02T08:00:00Z", 101e6)));
    expect((await getCompatibleUsage({ ...solo, apiKey: "spent" })).quotas.Daily).toMatchObject({ used: 101, remainingPercentage: 0 });
  });

  it("gets a runway from the daily window", async () => {
    answers(token(60e6), log(entry("2027-01-02T08:00:00Z", 50e6), entry("2027-01-01T08:00:00Z", 10e6)));
    mocks.rows = [{ bucket: "2027-01-02T08:00", model: "DeepSeek-V4.1-Flash", cost: 10 }];
    const { quotas } = await withRunways({ id: "c", provider: solo.provider }, await getCompatibleUsage(solo), NOW);
    expect(quotas.Daily.runway).toMatchObject({ state: "ends", left: 10, resetAt: RESET });
    expect(quotas.Daily.runway.hours).toBeCloseTo(4.8);
  });

  it("goes on from the total at midnight when the log is cut off", async () => {
    answers(token(52e6), log(entry("2027-01-02T01:00:00Z", 2e6), entry("2027-01-01T08:00:00Z", 50e6)));
    await getCompatibleUsage(solo);
    vi.setSystemTime(NOW + HOUR);
    const cutOff = log(entry("2027-01-02T10:30:00Z", 1e6));
    answers(token(80e6), cutOff);
    expect((await getCompatibleUsage(solo)).quotas.Daily.used).toBe(30);
    const unknown = await getCompatibleUsage({ ...solo, apiKey: "no earlier reading" });
    expect(unknown.quotas).toBeUndefined();
    expect(unknown.message).toContain("did not report");
  });

  it("asks rarely and keeps the last number while the host refuses more calls", async () => {
    answers(token(5e6), log(entry("2027-01-02T08:00:00Z", 5e6)));
    await getCompatibleUsage(solo);
    vi.setSystemTime(NOW + MINUTE);
    expect((await getCompatibleUsage(solo)).quotas.Daily.used).toBe(5);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    vi.setSystemTime(NOW + 2 * MINUTE);
    answers({ status: 429 }, { status: 429 });
    expect((await getCompatibleUsage(solo)).quotas.Daily.used).toBe(5);
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    // The number of yesterday says nothing about today.
    vi.setSystemTime(Date.parse(RESET) + MINUTE);
    expect(await getCompatibleUsage(solo)).toEqual({ message: expect.stringContaining("429") });
  });

  it("reports errors and missing numbers as a message, never as nothing used", async () => {
    const refused = { status: 401, body: { message: "Invalid token", success: false } };
    const good = log(entry("2027-01-02T08:00:00Z", 5e6));
    for (const [tokenAnswer, logAnswer, text] of [
      [refused, refused, "did not accept"], [token(5e6), { status: 500 }, "500"], [{ html: true }, { html: true }, "did not report"],
      [token(5e6), log(), "did not report"], [{ body: { data: {} } }, good, "did not report"], [token(5e6), log({ created_at: NOW / 1000 }), "did not report"],
    ]) {
      answers(tokenAnswer, logAnswer);
      expect(await getCompatibleUsage(solo)).toEqual({ message: expect.stringContaining(text) });
    }
  });
});
