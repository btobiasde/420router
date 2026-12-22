import { describe, expect, it } from "vitest";

const { getPricingForModel, calculateCostFromTokens } = await import("../../open-sse/providers/pricing.js");

const M = 1_000_000;

describe("static Claude price table (fallback)", () => {
  it("prices Sonnet 5.5 cache reads at $0.10, not Sonnet 5's $0.20", () => {
    for (const id of ["claude-sonnet-5-5", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-max"]) {
      expect(getPricingForModel("anthropic", id)).toMatchObject({ input: 2, output: 10, cached: 0.1, cache_creation: 2.5 });
    }
    expect(getPricingForModel("anthropic", "claude-sonnet-5")).toMatchObject({ cached: 0.2 });
  });

  it("prices Fable 5.1 cache reads at $0.25 and lists Opus 5 / 4.8 / Mythos", () => {
    expect(getPricingForModel("anthropic", "claude-fable-5-1")).toMatchObject({ cached: 0.25 });
    expect(getPricingForModel("anthropic", "claude-opus-5")).toMatchObject({ input: 5, output: 25, cached: 0.5 });
    expect(getPricingForModel("anthropic", "claude-opus-4-8")).toMatchObject({ input: 5, output: 25, cached: 0.5 });
    expect(getPricingForModel("anthropic", "claude-mythos-5-2")).toMatchObject({ input: 8, output: 40, cached: 0.2 });
  });
});

describe("cost math", () => {
  const haiku = () => getPricingForModel("anthropic", "claude-haiku-5-5");

  it("bills a Haiku 5.5 prompt over 100K tokens at the 5x tier, cache included", () => {
    // 90K cache read + 20K new input = 110K prompt: over the threshold even though most is a cache hit
    const tokens = { prompt_tokens: 110_000, cached_tokens: 90_000, cache_creation_input_tokens: 0, completion_tokens: 1_000 };
    const expected = (20_000 * 0.5 + 90_000 * 0.05 + 1_000 * 2.5) / M;
    expect(calculateCostFromTokens(tokens, haiku())).toBeCloseTo(expected, 10);
  });

  it("keeps the base Haiku 5.5 rate at exactly 100K tokens", () => {
    const tokens = { prompt_tokens: 100_000, cached_tokens: 0, completion_tokens: 0 };
    expect(calculateCostFromTokens(tokens, haiku())).toBeCloseTo(100_000 * 0.1 / M, 10);
  });

  it("bills 1-hour cache writes at 2x input and the rest at the 5-minute rate", () => {
    const sonnet = getPricingForModel("anthropic", "claude-sonnet-5-5");
    const tokens = {
      prompt_tokens: 10_000, cached_tokens: 0, completion_tokens: 0,
      cache_creation_input_tokens: 10_000, cache_creation_1h_input_tokens: 4_000,
    };
    expect(calculateCostFromTokens(tokens, sonnet)).toBeCloseTo((6_000 * 2.5 + 4_000 * 4) / M, 10);
  });

  it("is unchanged for usage without a 1-hour split", () => {
    const sonnet = getPricingForModel("anthropic", "claude-sonnet-5-5");
    const tokens = { prompt_tokens: 10_000, cached_tokens: 0, completion_tokens: 0, cache_creation_input_tokens: 10_000 };
    expect(calculateCostFromTokens(tokens, sonnet)).toBeCloseTo(10_000 * 2.5 / M, 10);
  });
});

