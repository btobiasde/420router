import { describe, expect, it } from "vitest";
import { getDefaultModel } from "../../open-sse/config/providerModels.js";
import { isCursorQuotaError } from "../../open-sse/utils/cursorQuota.js";

describe("codex default model", () => {
  it("defaults to gpt-5.6-sol for both id and alias", () => {
    expect(getDefaultModel("codex")).toBe("gpt-5.6-sol");
    expect(getDefaultModel("cx")).toBe("gpt-5.6-sol");
  });
});

describe("cursor quota classification", () => {
  it("does not treat Update Required as account quota", () => {
    expect(isCursorQuotaError({
      error: { message: "Update Required", type: "rate_limit_error", code: "ERROR_GPT_4_VISION_PREVIEW_RATE_LIMIT" },
    })).toBe(false);
    expect(isCursorQuotaError({
      error: { message: "rate limit exceeded", type: "rate_limit_error", code: "resource_exhausted" },
    })).toBe(true);
    expect(isCursorQuotaError({
      error: { message: "AI Model Not Found", type: "api_error", code: "model_not_found" },
    })).toBe(false);
  });
});
