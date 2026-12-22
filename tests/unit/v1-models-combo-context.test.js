import { describe, expect, it, vi } from "vitest";
import { setCatalogSource } from "../../open-sse/providers/capabilities.js";

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getCombos: vi.fn(),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => db);
vi.mock("@/lib/disabledModelsDb", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));

const { buildModelsList } = await import("../../src/app/api/v1/models/route.js");

const syncedLimits = { contextWindow: 180000, maxOutput: 16000 };

async function modelsWithCombo(providerId, modelId, combos) {
  db.getProviderConnections.mockResolvedValue([{
    id: 1,
    provider: providerId,
    isActive: true,
    providerSpecificData: { enabledModels: [modelId] },
  }]);
  db.getCombos.mockResolvedValue(combos);
  setCatalogSource({
    getModalities: () => null,
    getLimits: (provider, model) =>
      provider === providerId && model === modelId ? syncedLimits : null,
  });
  try {
    return await buildModelsList(["llm"]);
  } finally {
    setCatalogSource(null);
  }
}

describe("/v1/models combo limits", () => {
  it.each([
    ["ocg", "opencode-go", "mimo-v2.5"],
    ["xmtp", "xiaomi-tokenplan", "mimo-v2.5"],
    ["ps", "poolside", "custom-model"],
    ["ds", "deepseek", "deepseek-chat"],
  ])("uses the real provider for a %s UI-alias seat", async (uiAlias, providerId, modelId) => {
    const combo = { name: "ui-alias-combo", models: [`${uiAlias}/${modelId}`] };
    const models = await modelsWithCombo(providerId, modelId, [combo]);
    const published = models.find((model) => model.id === combo.name);

    expect(published).toMatchObject({
      context_length: 180000,
      max_completion_tokens: 16000,
      capabilities: { contextWindow: 180000, maxOutput: 16000 },
    });
  });

  it("carries provider-scoped limits through a nested combo", async () => {
    const models = await modelsWithCombo("opencode-go", "mimo-v2.5", [
      { name: "inner-combo", models: ["ocg/mimo-v2.5"] },
      { name: "outer-combo", models: ["inner-combo"] },
    ]);
    const outer = models.find((model) => model.id === "outer-combo");

    expect(outer).toMatchObject({
      context_length: 180000,
      max_completion_tokens: 16000,
      capabilities: { contextWindow: 180000, maxOutput: 16000 },
    });
  });

  it("lets a custom model cap replace the 64k default for a compatible prefix", async () => {
    const providerId = "openai-compatible-chat-test";
    db.getProviderConnections.mockResolvedValue([{
      id: 1,
      provider: providerId,
      isActive: true,
      providerSpecificData: { prefix: "tc", enabledModels: ["fable"] },
    }]);
    db.getCombos.mockResolvedValue([
      { name: "TC Fable", models: ["tc/fable"] },
    ]);
    db.getCustomModels.mockResolvedValue([
      {
        providerAlias: providerId,
        id: "fable",
        type: "llm",
        name: "TC Fable",
        caps: { contextWindow: 1000000, maxOutput: 128000 },
      },
    ]);
    setCatalogSource(null);
    try {
      const models = await buildModelsList(["llm"]);
      const row = models.find((model) => model.id === "tc/fable");
      const combo = models.find((model) => model.id === "TC Fable");
      expect(row).toMatchObject({
        context_length: 1000000,
        max_completion_tokens: 128000,
        capabilities: { contextWindow: 1000000, maxOutput: 128000 },
      });
      expect(combo).toMatchObject({
        context_length: 1000000,
        max_completion_tokens: 128000,
        capabilities: { contextWindow: 1000000, maxOutput: 128000 },
      });
    } finally {
      db.getCustomModels.mockResolvedValue([]);
      setCatalogSource(null);
    }
  });

  it("publishes Devin CLI's 200k limit for a dv combo seat", async () => {
    const models = await modelsWithCombo("devin-cli", "gpt-5.5-high", [
      { name: "devin-combo", models: ["dv/gpt-5.5-high"] },
    ]);
    const combo = models.find((model) => model.id === "devin-combo");

    expect(combo).toMatchObject({
      context_length: 200000,
      capabilities: { contextWindow: 200000 },
    });
  });
});
