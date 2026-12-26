import { beforeEach, describe, expect, it } from "vitest";
import {
  applyFastMode, dropFastMode, isFastModePaused, isFastModeRefusal, isFastRequest,
  pauseFastMode, ranFast, resetFastModePauses, supportsFastMode,
} from "../../open-sse/services/fastMode.js";
import { calculateCostFromTokens } from "../../open-sse/providers/pricing.js";
import { canonicalizeUsage, extractUsage, mergeUsage } from "../../open-sse/utils/usageTracking.js";
import { trackPrefix } from "../../open-sse/services/prefixTracker.js";

const refusal = (status, message = "", headers = {}) => new Response(JSON.stringify({ error: { message } }), { status, headers });

beforeEach(resetFastModePauses);

describe("which models have fast mode", () => {
  it.each([
    ["claude", "claude-opus-5-5", true],
    ["claude", "claude-fable-5-2", true],
    ["claude", "claude-opus-5", true],
    ["claude", "claude-opus-5-5(high)", true],
    ["claude", "claude-opus-5-6", false],
    ["claude", "claude-opus-4-8", false],
    ["claude", "claude-sonnet-5-6", false],
    ["codex", "gpt-6.3-astra", true],
    ["codex", "gpt-6.3-astra[1m]", true],
    ["codex", "gpt-image-2.5", false],
    ["openrouter", "claude-opus-5-5", false],
  ])("%s/%s: %s", (provider, model, expected) => expect(supportsFastMode(provider, model)).toBe(expected));
});

describe("applyFastMode", () => {
  it("sends the combo switch in the language of the provider", () => {
    const claude = { model: "claude-opus-5-5" };
    const codex = { model: "gpt-6.3-astra" };
    expect(applyFastMode(claude, "claude", { forced: true })).toBe(true);
    expect(applyFastMode(codex, "codex", { forced: true })).toBe(true);
    expect(claude.speed).toBe("fast");
    expect(codex.service_tier).toBe("priority");
  });

  it("maps speed of an Anthropic client to the Codex tier", () => {
    const body = { model: "gpt-6.3-astra" };
    applyFastMode(body, "codex", { clientSpeed: "fast" });
    expect(body.service_tier).toBe("priority");
  });

  it("removes speed for a Claude model that would answer with an error", () => {
    const body = { model: "claude-opus-5-6", speed: "fast" };
    expect(applyFastMode(body, "claude", { clientSpeed: "fast" })).toBe(false);
    expect(body).not.toHaveProperty("speed");
  });

  it("does not turn an OpenAI service tier into paid Anthropic speed", () => {
    const body = { model: "claude-opus-5-5", service_tier: "priority" };
    expect(applyFastMode(body, "claude")).toBe(false);
    expect(body).not.toHaveProperty("speed");
  });

  it("changes nothing without a wish or for other providers", () => {
    const codex = { model: "gpt-6.3-astra" };
    const other = { model: "x", speed: "fast", service_tier: "flex" };
    expect(applyFastMode(codex, "codex")).toBe(false);
    expect(applyFastMode(other, "openrouter", { forced: true })).toBe(false);
    expect(codex).toEqual({ model: "gpt-6.3-astra" });
    expect(other).toEqual({ model: "x", speed: "fast", service_tier: "flex" });
  });

  it("pauses per account and model and comes back afterwards", () => {
    const now = 1_000_000;
    const pauseMs = pauseFastMode("a", "claude-opus-5-5", refusal(429, "", { "retry-after": "5" }), "", now);
    expect(pauseMs).toBe(10 * 60 * 1000);
    const send = (connectionId, at) => applyFastMode({ model: "claude-opus-5-5" }, "claude", { forced: true, connectionId }, at);
    expect(send("a", now + 1000)).toBe(false);
    expect(send("b", now + 1000)).toBe(true);
    expect(send("a", now + pauseMs + 1)).toBe(true);
  });

  it("honours a long retry-after and waits longer when fast mode is not available", () => {
    expect(pauseFastMode("a", "m", refusal(429, "", { "retry-after": "3600" }), "", 0)).toBe(3600 * 1000);
    expect(pauseFastMode("a", "m", refusal(403), "", 0)).toBe(30 * 60 * 1000);
    expect(pauseFastMode("a", "m", refusal(429), "Usage credits are required for fast mode.", 0)).toBe(30 * 60 * 1000);
    expect(isFastModePaused("a", "m", 1)).toBe(true);
  });
});

describe("refusals", () => {
  it("treats limits as a refusal of the speed, a 400 only when it says so", async () => {
    expect(await isFastModeRefusal(refusal(429))).toBe(true);
    expect(await isFastModeRefusal(refusal(529))).toBe(true);
    expect(await isFastModeRefusal(refusal(400, "'claude-opus-4-8' does not support the `speed` parameter."))).toBe(true);
    expect(await isFastModeRefusal(refusal(400, "prompt is too long: 1200000 tokens"))).toBe(false);
    expect(await isFastModeRefusal(refusal(500))).toBe(false);
  });

  it("leaves the error body readable", async () => {
    const response = refusal(400, "prompt is too long");
    await isFastModeRefusal(response);
    expect(await response.text()).toContain("prompt is too long");
  });

  it("drops both spellings", () => {
    const body = { model: "m", speed: "fast", service_tier: "priority" };
    dropFastMode(body);
    expect(isFastRequest(body, "claude") || isFastRequest(body, "codex")).toBe(false);
  });
});

describe("booking", () => {
  const pricing = { input: 4, output: 20, cached: 0.2, cache_creation: 5, long_context: { threshold: 1000, input: 8, output: 30 } };

  it("doubles every rate, long context included", () => {
    for (const prompt_tokens of [900, 5000]) {
      const tokens = { prompt_tokens, cached_tokens: 300, cache_creation_input_tokens: 200, completion_tokens: 50 };
      expect(calculateCostFromTokens({ ...tokens, speed: "fast" }, pricing)).toBeCloseTo(2 * calculateCostFromTokens(tokens, pricing), 12);
    }
  });

  it("keeps the speed Anthropic reports through the stream", () => {
    const start = extractUsage({ type: "message_start", message: { usage: { input_tokens: 5, output_tokens: 1, speed: "standard" } } });
    const usage = mergeUsage(start, extractUsage({ type: "message_delta", usage: { output_tokens: 9 } }));
    expect(usage.speed).toBe("standard");
    expect(ranFast(usage, "fast")).toBe(false);
    expect(canonicalizeUsage(usage).prompt_tokens).toBe(5);
  });

  it("falls back to the requested speed when the provider does not say", () => {
    expect(ranFast({ prompt_tokens: 1 }, "fast")).toBe(true);
    expect(ranFast({ prompt_tokens: 1 }, null)).toBe(false);
  });
});

it("names the speed as the reason for a cache rewrite", () => {
  const send = (speed) => trackPrefix({
    sessionId: "fast-session", model: "claude-opus-5-5", connectionId: "a",
    body: { model: "claude-opus-5-5", speed, messages: [{ role: "user", content: "hi" }] },
  });
  send(undefined);
  expect(send("fast").settingsChanged).toEqual(["speed"]);
});
