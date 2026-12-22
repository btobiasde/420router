import { describe, expect, it } from "vitest";
import {
  remapCursorClientModel,
  resolveCursorUpstreamModelId,
  mapClaudeModelId,
  getExhaustedProviderFallback,
} from "../../open-sse/utils/cursorIdeModels.js";
import { inferRequestedProvider, displayProviderForRequest } from "../../open-sse/utils/clientDetector.js";
import { matchApiKeyEffort, catalogEntriesForApiKey } from "../../open-sse/utils/apiKeyForce.js";

describe("Cursor IDE model remap", () => {
  it("sends unprefixed GPT names to Codex instead of OpenAI, keeping Astra as Astra", () => {
    expect(remapCursorClientModel("gpt-5.6-sol")).toEqual({ provider: "codex", model: "gpt-5.6-sol" });
    expect(remapCursorClientModel("gpt-6-astra")).toEqual({ provider: "codex", model: "gpt-6-astra" });
    expect(remapCursorClientModel("gpt-5.6-luna")).toEqual({ provider: "codex", model: "gpt-5.6-luna" });
  });

  it("keeps Cursor auto/composer on the Cursor provider", () => {
    expect(remapCursorClientModel("auto")).toEqual({ provider: "cursor", model: "auto" });
    expect(remapCursorClientModel("default")).toEqual({ provider: "cursor", model: "default" });
    expect(remapCursorClientModel("composer-2.5")).toEqual({ provider: "cursor", model: "composer-2.5" });
    expect(remapCursorClientModel("cu/auto")).toEqual({ provider: "cursor", model: "auto" });
    expect(remapCursorClientModel("cu/composer-2.5")).toEqual({ provider: "cursor", model: "composer-2.5" });
    expect(remapCursorClientModel("cursor/gpt-6-astra")).toEqual({ provider: "cursor", model: "gpt-6-astra" });
    expect(remapCursorClientModel("cu/grok-4.6")).toEqual({ provider: "cursor", model: "grok-4.6" });
    expect(remapCursorClientModel("kc/kilo-auto/free")).toEqual({ provider: "kilocode", model: "kilo-auto/free" });
    expect(remapCursorClientModel("kilo-auto/free")).toEqual({ provider: "kilocode", model: "kilo-auto/free" });
    expect(remapCursorClientModel("kilocode/kilo-auto/efficient")).toEqual({ provider: "kilocode", model: "kilo-auto/efficient" });
  });

  it("does not rewrite an explicit Codex model id", () => {
    expect(remapCursorClientModel("cx/gpt-6-astra")).toBeNull();
    expect(remapCursorClientModel("codex/gpt-6-astra")).toBeNull();
    expect(remapCursorClientModel("cx/gpt-5.6-luna")).toBeNull();
    expect(remapCursorClientModel("cx/gpt-5.6-sol")).toBeNull();
    expect(remapCursorClientModel("cx-gpt-6-astra")).toEqual({ provider: "codex", model: "gpt-6-astra" });
    expect(remapCursorClientModel("9router/cx/gpt-6-astra")).toEqual({ provider: "codex", model: "gpt-6-astra" });
  });

  it("maps Claude Code aliases and dotted Claude ids onto Claude Code OAuth", () => {
    expect(remapCursorClientModel("sonnet")).toEqual({ provider: "claude", model: "claude-sonnet-5" });
    expect(remapCursorClientModel("opus")).toEqual({ provider: "claude", model: "claude-opus-5" });
    expect(remapCursorClientModel("haiku")).toEqual({ provider: "claude", model: "claude-haiku-5-5" });
    expect(remapCursorClientModel("fable")).toEqual({ provider: "claude", model: "claude-fable-5-2" });
    expect(remapCursorClientModel("claude-sonnet-5")).toEqual({ provider: "claude", model: "claude-sonnet-5" });
    expect(remapCursorClientModel("claude-4.5-sonnet")).toEqual({ provider: "claude", model: "claude-sonnet-5" });
    expect(remapCursorClientModel("claude-opus-5")).toEqual({ provider: "claude", model: "claude-opus-5" });
  });

  it("keeps full Claude point-release ids instead of collapsing them onto the major", () => {
    expect(remapCursorClientModel("claude-opus-5-5")).toEqual({ provider: "claude", model: "claude-opus-5-5" });
    expect(remapCursorClientModel("claude-sonnet-5-5")).toEqual({ provider: "claude", model: "claude-sonnet-5-5" });
    expect(remapCursorClientModel("claude-fable-5-2")).toEqual({ provider: "claude", model: "claude-fable-5-2" });
    expect(remapCursorClientModel("claude-haiku-5-5")).toEqual({ provider: "claude", model: "claude-haiku-5-5" });
    expect(remapCursorClientModel("claude-sonnet-4-6")).toEqual({ provider: "claude", model: "claude-sonnet-4-6" });
  });

  it("passes cc/ and claude/ prefixed ids through untouched", () => {
    expect(remapCursorClientModel("cc/claude-fable-5-2")).toBeNull();
    expect(remapCursorClientModel("cc/claude-haiku-5-5")).toBeNull();
    expect(remapCursorClientModel("cc/claude-opus-5")).toBeNull();
    expect(remapCursorClientModel("claude/claude-opus-5-5")).toBeNull();
  });

  it("maps dotted Gemini / Kimi / Grok / Cursor-Grok names away from OpenAI", () => {
    expect(remapCursorClientModel("gemini-3.8-flash")).toEqual({ provider: "gemini", model: "gemini-3.8-flash" });
    expect(remapCursorClientModel("kimi-k2.5")).toEqual({ provider: "kimi", model: "kimi-k2.5" });
    expect(remapCursorClientModel("grok-4.6")).toEqual({ provider: "xai", model: "grok-4" });
    expect(remapCursorClientModel("cursor-grok-4.6")).toEqual({ provider: "cursor", model: "cursor-grok-4.6" });
    expect(remapCursorClientModel("cu/cursor-grok-4.6")).toEqual({ provider: "cursor", model: "cursor-grok-4.6" });
    expect(remapCursorClientModel("cu/claude-4.5-sonnet")).toEqual({ provider: "cursor", model: "claude-4.5-sonnet" });
    expect(remapCursorClientModel("cu/kimi-k2.5")).toEqual({ provider: "cursor", model: "kimi-k2.5" });
    expect(remapCursorClientModel("cu/gemini-3.8-flash")).toEqual({ provider: "cursor", model: "gemini-3.8-flash" });
  });

  it("maps OpenCode CLI dashed keys and 9router/ prefix onto real providers", () => {
    expect(remapCursorClientModel("cc-claude-sonnet-5")).toEqual({ provider: "claude", model: "claude-sonnet-5" });
    expect(remapCursorClientModel("cx-gpt-5.6-sol")).toEqual({ provider: "codex", model: "gpt-5.6-sol" });
    expect(remapCursorClientModel("9router/cc-claude-sonnet-5")).toEqual({ provider: "claude", model: "claude-sonnet-5" });
    expect(remapCursorClientModel("9router/cc/claude-sonnet-5")).toEqual({ provider: "claude", model: "claude-sonnet-5" });
    expect(remapCursorClientModel("big-pickle")).toEqual({ provider: "opencode", model: "big-pickle" });
    expect(remapCursorClientModel("oc/big-pickle")).toBeNull();
    expect(remapCursorClientModel("opencode/mimo-v2.5-free")).toEqual({ provider: "opencode", model: "mimo-v2.5-free" });
  });

  it("keeps Claude Fable as requested and rewrites the AG medium alias", () => {
    expect(remapCursorClientModel("cc/claude-fable-5-1")).toBeNull();
    expect(remapCursorClientModel("ag/gemini-3.5-flash-medium")).toEqual({
      provider: "antigravity",
      model: "gemini-3.5-flash-low",
    });
  });

  it("sends composer and grok ids through and keeps auto as default", () => {
    expect(resolveCursorUpstreamModelId("cu/composer-2.5")).toBe("composer-2.5");
    expect(resolveCursorUpstreamModelId("cu/composer-2.5-fast")).toBe("composer-2.5-fast");
    expect(resolveCursorUpstreamModelId("cu/grok-4.6")).toBe("grok-4.6");
    expect(resolveCursorUpstreamModelId("cursor-grok-4.6")).toBe("cursor-grok-4.6");
    expect(resolveCursorUpstreamModelId("auto")).toBe("default");
  });
});

describe("Claude id canonicalization", () => {
  it("maps versioned / dotted Claude names onto registry ids", () => {
    expect(mapClaudeModelId("claude-4.5-sonnet")).toBe("claude-sonnet-5");
    expect(mapClaudeModelId("claude-4.6-opus-max")).toBe("claude-opus-5");
    expect(mapClaudeModelId("claude-4.5-haiku")).toBe("claude-haiku-5-5");
    expect(mapClaudeModelId("claude-4.5-opus-high-thinking")).toBe("claude-opus-5");
  });

  it("passes full claude-<family>-<version> ids through unchanged", () => {
    expect(mapClaudeModelId("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(mapClaudeModelId("claude-fable-5.1")).toBe("claude-fable-5.1");
    expect(mapClaudeModelId("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5-20251001");
    expect(mapClaudeModelId("claude-mythos-5-2")).toBe("claude-mythos-5-2");
  });
});

describe("exhausted provider fallback", () => {
  it("only remaps same-family ids, never Claude/Grok/Astra onto GPT Sol", () => {
    expect(getExhaustedProviderFallback("anthropic", "claude-sonnet-5")).toEqual({
      provider: "claude",
      model: "claude-sonnet-5",
    });
    expect(getExhaustedProviderFallback("claude", "claude-opus-5")).toBeNull();
    expect(getExhaustedProviderFallback("kimi", "kimi-k2.5")).toBeNull();
    expect(getExhaustedProviderFallback("xai", "grok-4")).toBeNull();
    expect(getExhaustedProviderFallback("codex", "gpt-6-astra")).toBeNull();
    expect(getExhaustedProviderFallback("gemini", "gemini-3.8-flash")).toBeNull();
    expect(getExhaustedProviderFallback("cursor", "claude-4.5-sonnet")).toEqual({
      provider: "claude",
      model: "claude-sonnet-5",
    });
    expect(getExhaustedProviderFallback("cursor", "composer-2.5")).toBeNull();
    expect(getExhaustedProviderFallback("cursor", "auto")).toBeNull();
    expect(getExhaustedProviderFallback("opencode", "big-pickle")).toBeNull();
  });
});

describe("api key model=effort list", () => {
  it("matches the requested model and keeps effort names free-form", () => {
    const rules = [
      { model: "free", effort: "high" },
      { model: "cx/gpt-5.6-sol", effort: "xhigh" },
      { model: "*", effort: "low" },
    ];
    expect(matchApiKeyEffort(rules, "cu/auto", "free")).toBe("high");
    expect(matchApiKeyEffort(rules, "auto")).toBe("low");
    expect(matchApiKeyEffort(rules, "cx/gpt-5.6-sol")).toBe("xhigh");
    expect(matchApiKeyEffort(rules, "gpt-5.6-sol")).toBe("xhigh");
    expect(matchApiKeyEffort(rules, "oc/big-pickle")).toBe("low");
  });

  it("puts api-key models and effort suffixes into the catalog", () => {
    const entries = catalogEntriesForApiKey({
      forceModel: "free",
      forceRules: [{ model: "free", effort: "xhigh" }, { model: "cx/gpt-5.6-sol", effort: "high" }],
    });
    expect(entries.map((e) => e.id)).toEqual([
      "free",
      "free(xhigh)",
      "cx/gpt-5.6-sol",
      "cx/gpt-5.6-sol(high)",
    ]);
  });
});

describe("requested provider display", () => {
  it("shows Cursor for auto/composer even if the request was remapped to Codex", () => {
    expect(inferRequestedProvider("auto")).toBe("cursor");
    expect(inferRequestedProvider("cu/auto")).toBe("cursor");
    expect(inferRequestedProvider("cu/composer-2.5")).toBe("cursor");
    expect(displayProviderForRequest({
      requestedModel: "cu/auto",
      provider: "codex",
    })).toBe("cursor");
  });

  it("shows the routed combo member provider for combo names like free", () => {
    expect(inferRequestedProvider("free")).toBeNull();
    expect(displayProviderForRequest({
      requestedModel: "free",
      provider: "opencode",
    })).toBe("opencode");
  });
});
