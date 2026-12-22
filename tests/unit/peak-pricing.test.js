import { describe, expect, it } from "vitest";
import {
  DEEPSEEK_SCHEDULE, PLAN_PEAK_HOURS, effectiveRates, isPeak, nextChange, validatePeak, windowsInZone,
} from "../../open-sse/providers/peakPricing.js";
import { calculateCostFromTokens, getPricingForModel } from "../../open-sse/providers/pricing.js";
import { aggregateInsights } from "../../src/lib/insights/compute.js";

const at = (iso) => Date.parse(iso);
const M = 1_000_000;
const peak = (patch) => isPeak(DEEPSEEK_SCHEDULE, at(patch));
const flash = () => getPricingForModel("deepseek", "deepseek-v4.1-flash");
const TOKENS = { prompt_tokens: M, completion_tokens: M };

describe("isPeak", () => {
  it("is exact to the minute at the window borders", () => {
    expect(peak("2026-12-22T00:59:59Z")).toBe(false);
    expect(peak("2026-12-22T01:00:00Z")).toBe(true);
    expect(peak("2026-12-22T03:59:59Z")).toBe(true);
    expect(peak("2026-12-22T04:00:00Z")).toBe(false);
    expect(peak("2026-12-22T05:59:00Z")).toBe(false);
    expect(peak("2026-12-22T06:00:00Z")).toBe(true);
    expect(peak("2026-12-22T10:00:00Z")).toBe(false);
  });

  it("treats weekends and Chinese holidays as off-peak", () => {
    expect(peak("2026-12-26T02:00:00Z")).toBe(false);
    expect(peak("2027-02-08T02:00:00Z")).toBe(false);
    expect(peak("2027-10-07T07:00:00Z")).toBe(false);
    expect(peak("2027-10-08T07:00:00Z")).toBe(true);
    expect(peak("2028-01-03T02:00:00Z")).toBe(true);
  });

  it("uses the Beijing calendar date for holidays", () => {
    const schedule = { timezone: "UTC", holidays: "CN", windows: [{ days: [2, 4], start: "15:00", end: "18:00" }] };
    expect(isPeak(schedule, at("2027-06-08T15:30:00Z"))).toBe(true);
    expect(isPeak(schedule, at("2027-06-08T16:00:00Z"))).toBe(false);
    expect(isPeak({ ...schedule, holidays: null }, at("2027-06-08T16:00:00Z"))).toBe(true);
  });

  it("lets a window cross midnight, counted to its start day", () => {
    const schedule = { timezone: "UTC", windows: [{ days: [5], start: "22:00", end: "02:00" }] };
    expect(isPeak(schedule, at("2026-12-25T21:59:00Z"))).toBe(false);
    expect(isPeak(schedule, at("2026-12-25T23:00:00Z"))).toBe(true);
    expect(isPeak(schedule, at("2026-12-26T01:59:00Z"))).toBe(true);
    expect(isPeak(schedule, at("2026-12-26T02:00:00Z"))).toBe(false);
    expect(isPeak(schedule, at("2026-12-25T01:00:00Z"))).toBe(false);
  });

  it("keeps wall clock times across a DST change", () => {
    const schedule = { timezone: "Europe/Berlin", windows: [{ days: [1, 2, 3, 4, 5, 6, 7], start: "09:00", end: "10:00" }] };
    expect(isPeak(schedule, at("2027-03-27T08:00:00Z"))).toBe(true);
    expect(isPeak(schedule, at("2027-03-28T07:00:00Z"))).toBe(true);
    expect(isPeak(schedule, at("2027-03-28T08:00:00Z"))).toBe(false);
    const night = { ...schedule, windows: [{ days: [7], start: "01:00", end: "03:00" }] };
    expect(isPeak(night, at("2027-03-28T00:59:00Z"))).toBe(true);
    expect(isPeak(night, at("2027-03-28T01:00:00Z"))).toBe(false);
  });
});

describe("nextChange", () => {
  const until = (iso, schedule = DEEPSEEK_SCHEDULE) => {
    const { until: ms } = nextChange(schedule, at(iso));
    return ms === null ? null : new Date(ms).toISOString();
  };

  it("finds the next border", () => {
    expect(nextChange(DEEPSEEK_SCHEDULE, at("2026-12-22T02:00:00Z"))).toEqual({ peak: true, until: at("2026-12-22T04:00:00Z") });
    expect(until("2026-12-25T10:00:00Z")).toBe("2026-12-28T01:00:00.000Z");
    expect(until("2027-02-04T11:00:00Z")).toBe("2027-02-15T01:00:00.000Z");
  });

  it("returns null when the state never changes", () => {
    const always = { timezone: "UTC", windows: [{ days: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "24:00" }] };
    expect(until("2026-12-22T02:00:00Z", always)).toBeNull();
  });

  it("follows the zone of the schedule", () => {
    expect(until("2026-12-22T00:00:00Z", PLAN_PEAK_HOURS.glm)).toBe("2026-12-22T06:00:00.000Z");
    expect(windowsInZone(PLAN_PEAK_HOURS.glm, "UTC", at("2026-12-22T00:00:00Z"))).toEqual([{ start: "06:00", end: "10:00", days: [1, 2, 3, 4, 5] }]);
  });
});

describe("rates", () => {
  it("returns flat pricing untouched", () => {
    const flat = { input: 1, output: 2 };
    expect(effectiveRates(flat, at("2026-12-22T02:00:00Z"))).toBe(flat);
  });

  it("scales missing peak fields from the base rates", () => {
    const pricing = { input: 2, output: 4, cached: 0.2, reasoning: 4, cache_creation: 2.5, peak: { ...DEEPSEEK_SCHEDULE, rates: { input: 4, output: 10 } } };
    expect(effectiveRates(pricing, at("2026-12-22T02:00:00Z"))).toMatchObject({ input: 4, output: 10, cached: 0.4, reasoning: 10, cache_creation: 5 });
  });

  it("keeps the long context surcharge on top of the peak rates", () => {
    const pricing = {
      input: 1, output: 2, long_context: { threshold: 100, input: 3, output: 5 },
      peak: { ...DEEPSEEK_SCHEDULE, rates: { input: 2, output: 4 } },
    };
    const tokens = { prompt_tokens: 200, completion_tokens: 100 };
    expect(calculateCostFromTokens(tokens, pricing, at("2026-12-22T02:00:00Z"))).toBeCloseTo((200 * 6 + 100 * 10) / M, 12);
    expect(calculateCostFromTokens(tokens, pricing, at("2026-12-22T05:00:00Z"))).toBeCloseTo((200 * 3 + 100 * 5) / M, 12);
  });

  it("prices a DeepSeek request by its time", () => {
    const cost = (iso) => calculateCostFromTokens(TOKENS, flash(), at(iso));
    expect(cost("2026-12-22T02:00:00Z")).toBeCloseTo(1.5, 10);
    expect(cost("2026-12-22T05:00:00Z")).toBeCloseTo(0.75, 10);
    expect(cost("2026-12-26T02:00:00Z")).toBeCloseTo(0.75, 10);
    expect(cost("2027-02-08T02:00:00Z")).toBeCloseTo(0.75, 10);
  });

  it("prices cached tokens with the cached rate of the hour", () => {
    const tokens = { prompt_tokens: M, cached_tokens: M };
    expect(calculateCostFromTokens(tokens, flash(), at("2026-12-22T02:00:00Z"))).toBeCloseTo(0.006, 10);
    expect(calculateCostFromTokens(tokens, flash(), at("2026-12-22T05:00:00Z"))).toBeCloseTo(0.003, 10);
  });

  it("carries the built-in time based entries", () => {
    expect(getPricingForModel("deepseek", "deepseek-v4-pro-max")).toMatchObject({ input: 0.66, peak: { holidays: "CN", rates: { input: 1.32, output: 3.96, cached: 0.044 } } });
    expect(getPricingForModel("openrouter", "deepseek/deepseek-v4.1-flash-1214").peak.rates.input).toBe(0.3);
    expect(getPricingForModel("alims-intl", "deepseek-v4-flash-0731").peak.rates.output).toBe(1.32);
    expect(getPricingForModel("opencode-go", "deepseek-v4.1-flash-fast")).toMatchObject({ input: 0.3, peak: { holidays: null, rates: { input: 0.6, output: 2.4, cached: 0.012 } } });
    expect(getPricingForModel("minimax", "MiniMax-M3.1-Flash")).not.toHaveProperty("peak");
    expect(getPricingForModel("alicode-intl", "deepseek-v4.1-flash")).not.toHaveProperty("peak");
    expect(getPricingForModel("opencode-zen", "deepseek-v4-pro")).not.toHaveProperty("peak");
  });

  it("prices insight rows by their own time", () => {
    const rows = ["2026-12-22T02:00", "2026-12-22T05:00"].map((timestamp) => ({ timestamp: `${timestamp}:00.000Z`, provider: "deepseek", model: "deepseek-v4.1-flash", tokens: TOKENS }));
    expect(aggregateInsights(rows, getPricingForModel).totals.cost.actual).toBeCloseTo(2.25, 10);
  });
});

describe("validatePeak", () => {
  const good = { timezone: "UTC", windows: [{ days: [2, 1, 1], start: "22:00", end: "24:00" }], holidays: "CN", rates: { input: 1, output: 2 } };

  it("normalizes valid input", () => {
    expect(validatePeak(good)).toMatchObject({ ok: true, value: { windows: [{ days: [1, 2], start: "22:00", end: "24:00" }], holidays: "CN" } });
  });

  it.each([
    ["no object", null],
    ["bad zone", { ...good, timezone: "Mars/Base" }],
    ["no window", { ...good, windows: [] }],
    ["too many windows", { ...good, windows: Array(15).fill(good.windows[0]) }],
    ["no day", { ...good, windows: [{ days: [], start: "01:00", end: "02:00" }] }],
    ["bad day", { ...good, windows: [{ days: [8], start: "01:00", end: "02:00" }] }],
    ["start 24:00", { ...good, windows: [{ days: [1], start: "24:00", end: "02:00" }] }],
    ["bad time", { ...good, windows: [{ days: [1], start: "1:00", end: "02:00" }] }],
    ["unknown holidays", { ...good, holidays: "DE" }],
    ["no rates", { ...good, rates: undefined }],
    ["negative rate", { ...good, rates: { input: -1, output: 2 } }],
    ["unknown rate", { ...good, rates: { input: 1, output: 2, foo: 1 } }],
  ])("rejects %s", (_, input) => {
    expect(validatePeak(input).ok).toBe(false);
  });
});

describe("Claude 5.6 rates", () => {
  it("uses the official price for every spelling, not the family fallback", async () => {
    const { getPricingForModel } = await import("open-sse/providers/pricing.js");
    for (const id of ["claude-opus-5-6", "claude-opus-5-6-thinking", "anthropic/claude-opus-5.6"]) {
      expect(getPricingForModel("claude", id)).toMatchObject({ input: 4, output: 20, cached: 0.2, cache_creation: 5 });
    }
    for (const id of ["claude-sonnet-5-6", "claude-sonnet-5-6-high", "anthropic/claude-sonnet-5.6"]) {
      expect(getPricingForModel("claude", id)).toMatchObject({ input: 2, output: 10, cached: 0.1, cache_creation: 2.5 });
    }
    expect(getPricingForModel("claude", "claude-opus-5")).toMatchObject({ input: 5, output: 25 });
  });
});
