import { describe, expect, it } from "vitest";
import { checkFallbackError, isNonAccountError, isCapabilityError } from "../../open-sse/services/accountFallback.js";
import { CAPABILITY_COOLDOWN_MS, OVERLOADED_COOLDOWN_MS } from "../../open-sse/config/errorConfig.js";

describe("account fallback classification", () => {
  it("treats Kiro content-length errors as non-account errors", () => {
    const errorText = '{"message":"Input is too long.","reason":"CONTENT_LENGTH_EXCEEDS_THRESHOLD"}';

    expect(isNonAccountError(400, errorText)).toBe(true);
  });

  it("does not classify rate limits as non-account errors", () => {
    expect(isNonAccountError(429, "rate limit exceeded")).toBe(false);

    const fallback = checkFallbackError(429, "rate limit exceeded");
    expect(fallback.shouldFallback).toBe(true);
    expect(fallback.cooldownMs).toBeGreaterThan(0);
  });

  it("treats HTTP 413 payload-too-large as a non-account error", () => {
    expect(isNonAccountError(413, "Payload Too Large")).toBe(true);
  });

  it("treats Kiro malformed payload errors as non-account errors", () => {
    expect(isNonAccountError(400, "Improperly formed request")).toBe(true);
  });

  it("locks ChatGPT-without-Codex model rejections for hours, not 30s", () => {
    const msg = "The 'gpt-5.6-sol' model is not supported when using Codex with a ChatGPT account.";
    expect(isCapabilityError(msg)).toBe(true);
    expect(isNonAccountError(400, msg)).toBe(false);

    const fallback = checkFallbackError(400, msg);
    expect(fallback.shouldFallback).toBe(true);
    expect(fallback.cooldownMs).toBe(CAPABILITY_COOLDOWN_MS);
  });

  it("falls back on servers-overloaded without a long rate-limit backoff", () => {
    const fallback = checkFallbackError(200, "Servers are overloaded. Please try again later.");
    expect(fallback.shouldFallback).toBe(true);
    expect(fallback.cooldownMs).toBe(OVERLOADED_COOLDOWN_MS);
  });

  it("falls back on HTTP 503/500 so combo can try the next model", () => {
    expect(checkFallbackError(503, "Service Unavailable").shouldFallback).toBe(true);
    expect(checkFallbackError(503, "").cooldownMs).toBe(OVERLOADED_COOLDOWN_MS);
    expect(checkFallbackError(500, "Internal server error").shouldFallback).toBe(true);
  });
});
