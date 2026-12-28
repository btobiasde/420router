import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: vi.fn() }));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { PROVIDER_MODELS, getModelSupportedFormats, getModelTargetFormat } from "../../open-sse/config/providerModels.js";
import { PROVIDERS } from "../../open-sse/config/providers.js";
import { gatewayLevels } from "../../open-sse/config/gatewayEffort.js";
import { DefaultExecutor } from "../../open-sse/executors/default.js";
import { getPricingForModel, PROVIDER_PRICING } from "../../open-sse/providers/pricing.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { resolveTransport } from "../../open-sse/services/provider.js";
import { resolveProviderAlias } from "../../open-sse/services/model.js";
import { getUsageForProvider } from "../../open-sse/services/usage.js";
import { applyThinking } from "../../open-sse/translator/concerns/thinkingUnified.js";
import { prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";
import { USAGE_APIKEY_PROVIDERS, APIKEY_PROVIDERS } from "../../src/shared/constants/providers.js";
import { ALIAS_TO_ID, PROVIDER_IDS } from "../../src/shared/constants/providerIds.data.js";
import { FILTERS } from "../../src/app/api/providers/suggested-models/filters.js";

const BASE = "https://api.oneprovider.dev/v1";
const ids = PROVIDER_MODELS.op.map((m) => m.id);

// Same rule as chatCore: the matched transport when declared, else the target one.
function endpoint(sourceFormat, model) {
  const supported = getModelSupportedFormats("op", model);
  const target = getModelTargetFormat("op", model);
  const transport = !supported || supported.includes(sourceFormat)
    ? resolveTransport("oneprovider", sourceFormat)
    : target ? resolveTransport("oneprovider", target) : null;
  return transport?.baseUrl || PROVIDERS.oneprovider.baseUrl;
}

describe("OneProvider registry", () => {
  it("is an API key provider reachable as op/ and oneprovider/", () => {
    expect(APIKEY_PROVIDERS.oneprovider.name).toBe("OneProvider");
    expect(resolveProviderAlias("op")).toBe("oneprovider");
    expect(resolveProviderAlias("oneprovider")).toBe("oneprovider");
    expect(PROVIDER_IDS.oneprovider).toBe(true);
    expect(ALIAS_TO_ID.op).toBe("oneprovider");
  });

  it("lists every id once and prices all of them", () => {
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(PROVIDER_PRICING.oneprovider[id], id).toMatchObject({ input: expect.any(Number), output: expect.any(Number), cached: expect.any(Number) });
  });

  it("uses its own rates instead of the vendor's", () => {
    expect(getPricingForModel("oneprovider", "deepseek-v4.1-flash")).toEqual({ input: 0.3, output: 1.2, cached: 0.006, reasoning: 1.2 });
    expect(getPricingForModel("oneprovider", "claude-opus-5-6")).toMatchObject({ input: 4, output: 20, cached: 0.2, cache_creation: 5 });
  });

  it("states what the catalog says where the patterns are wrong", () => {
    expect(getCapabilitiesForModel("oneprovider", "minimax-m4")).toMatchObject({ vision: true, contextWindow: 1000000, tools: true });
    expect(getCapabilitiesForModel("oneprovider", "qwen3.7-max").vision).toBe(false);
  });
});

describe("OneProvider endpoints", () => {
  it.each(["openai", "claude", "openai-responses"])("sends Claude models to /messages for %s clients", (format) => {
    for (const model of ["claude-opus-5-6", "claude-sonnet-5-6(high)", "claude-opus-7"]) expect(endpoint(format, model)).toBe(`${BASE}/messages`);
  });

  it("keeps GPT on the client's OpenAI endpoint and uses /responses for Claude clients", () => {
    for (const model of ["gpt-6.2-sol", "gpt-8-new"]) {
      expect(endpoint("openai", model)).toBe(`${BASE}/chat/completions`);
      expect(endpoint("openai-responses", model)).toBe(`${BASE}/responses`);
      expect(endpoint("claude", model)).toBe(`${BASE}/responses`);
    }
  });

  it("never sends another vendor to /messages", () => {
    for (const model of ["deepseek-v4.1-flash", "glm-5.4", "kimi-k3.1-pro", "glm-5.4-abliterated", "some-new-model"]) {
      for (const format of ["openai", "claude", "openai-responses"]) expect(endpoint(format, model), `${format} ${model}`).toBe(`${BASE}/chat/completions`);
    }
  });
});

describe("OneProvider requests", () => {
  const executor = new DefaultExecutor("oneprovider");
  const creds = (format, extra = {}) => ({ apiKey: "sk-test", runtimeTransport: resolveTransport("oneprovider", format), ...extra });

  it("sends the key in exactly one header", () => {
    const claude = executor.buildHeaders(creds("claude"), true, "", "claude-opus-5-6");
    expect(claude["x-api-key"]).toBe("sk-test");
    expect(claude["anthropic-version"]).toBeTruthy();
    expect(claude.Authorization).toBeUndefined();
    const chat = executor.buildHeaders(creds("openai"), true, "", "glm-5.4");
    expect(chat.Authorization).toBe("Bearer sk-test");
    expect(chat["x-api-key"]).toBeUndefined();
  });

  it("forwards the client's Anthropic beta flags to /messages only", () => {
    const rawHeaders = { "anthropic-beta": "context-management-2025-06-27" };
    expect(executor.buildHeaders(creds("claude", { rawHeaders }), true, "", "claude-opus-5-6")["Anthropic-Beta"]).toBe("context-management-2025-06-27");
    expect(executor.buildHeaders(creds("openai", { rawHeaders }), true, "", "glm-5.4")["Anthropic-Beta"]).toBeUndefined();
    expect(executor.buildHeaders(creds("claude"), true, "", "claude-opus-5-6")["Anthropic-Beta"]).toBeUndefined();
  });

  it("asks for stream usage on chat completions only", () => {
    const body = () => ({ messages: [{ role: "user", content: "hi" }] });
    expect(executor.transformRequest("glm-5.4", body(), true, creds("openai")).stream_options).toEqual({ include_usage: true });
    expect(executor.transformRequest("glm-5.4", body(), true, { apiKey: "sk-test" }).stream_options).toEqual({ include_usage: true });
    expect(executor.transformRequest("glm-5.4", body(), false, creds("openai")).stream_options).toBeUndefined();
    expect(executor.transformRequest("claude-opus-5-6", body(), true, creds("claude")).stream_options).toBeUndefined();
    expect(new DefaultExecutor("openrouter").transformRequest("x", body(), true, { apiKey: "k" }).stream_options).toBeUndefined();
  });

  it("maps effort to the levels in the catalog", () => {
    expect(gatewayLevels("oneprovider", "claude-opus-5-6")).toBeNull();
    expect(gatewayLevels("oneprovider", "gpt-6.2-sol")).toBeNull();
    const effort = (model, level) => applyThinking("openai", model, { reasoning_effort: level }, "oneprovider");
    expect(effort("glm-5.3", "medium")).toEqual({ reasoning_effort: "high" });
    expect(effort("deepseek-v4-flash", "max")).toEqual({ reasoning_effort: "max" });
    expect(effort("deepseek-v4-flash", "none")).toEqual({ reasoning_effort: "low" });
    expect(effort("gemini-helium", "minimal")).toEqual({ reasoning_effort: "minimal" });
    expect(effort("kimi-k3.1-pro", "max")).toEqual({ reasoning_effort: "high" });
    expect(applyThinking("openai-responses", "gpt-6.2-sol", { reasoning_effort: "high" }, "oneprovider").reasoning).toMatchObject({ effort: "high" });
    expect(applyThinking("claude", "claude-opus-5-6", { reasoning_effort: "high" }, "oneprovider").output_config).toEqual({ effort: "high" });
  });

  it("keeps Anthropic's web search tool", () => {
    const tools = [{ type: "web_search_20250305", name: "web_search" }, { name: "read", input_schema: { type: "object" } }];
    const body = prepareClaudeRequest({ model: "claude-opus-5-6", messages: [{ role: "user", content: "hi" }], tools }, "oneprovider");
    expect(body.tools.map((t) => t.type || t.name)).toEqual(["web_search_20250305", "read"]);
  });
});

describe("OneProvider balance and suggestions", () => {
  beforeEach(() => vi.clearAllMocks());
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const usage = () => getUsageForProvider({ provider: "oneprovider", apiKey: " sk-test " });

  it("shows the prepaid balance", async () => {
    proxyAwareFetch.mockResolvedValueOnce(json({ object: "balance", balance_usd: 54.77, is_active: true }));
    expect(USAGE_APIKEY_PROVIDERS).toContain("oneprovider");
    expect(await usage()).toMatchObject({ plan: "OneProvider", quotas: { "Balance (USD)": { total: 54.77, isCreditBalance: true, currency: "USD" } } });
    expect(proxyAwareFetch.mock.calls[0][0]).toBe(`${BASE}/dashboard/balance`);
    expect(proxyAwareFetch.mock.calls[0][1].headers.Authorization).toBe("Bearer sk-test");
  });

  it("reports an empty balance as zero and unusable answers as a message", async () => {
    proxyAwareFetch.mockResolvedValueOnce(json({ balance_usd: 0, is_active: false }));
    expect(await usage()).toMatchObject({ plan: "OneProvider (Key paused)", quotas: { "Balance (USD)": { total: 0, remainingPercentage: 0 } } });
    proxyAwareFetch.mockResolvedValueOnce(json({ balance_usd: null }));
    expect((await usage()).quotas).toBeUndefined();
    proxyAwareFetch.mockResolvedValueOnce(json({}, 401));
    expect((await usage()).message).toContain("rejected");
  });

  it("suggests chat models only", () => {
    const model = (id, output) => ({ id, name: id, context_length: 0, architecture: { output_modalities: output } });
    const out = FILTERS.oneprovider([model("glm-5.4", ["text"]), model("gpt-image-2", ["image"]), model("gpt-realtime", ["text", "audio"]), model("grok-stt", ["text"]), model("gpt-transcribe", ["text"])]);
    expect(out.map((m) => m.id)).toEqual(["glm-5.4"]);
  });
});
