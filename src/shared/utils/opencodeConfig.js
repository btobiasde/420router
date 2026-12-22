/**
 * OpenCode identifies models as provider_id/model_id (first slash only).
 * 9Router ids like cc/claude-sonnet-5 cannot be config keys. Use a dash key
 * and keep the real 9Router id on `id` so the OpenAI-compatible client
 * sends the slash form upstream.
 */
export function toOpenCodeModelKey(modelId) {
  return String(modelId || "").trim().replaceAll("/", "-");
}

export function buildOpenCodeProviderModels(modelIds = []) {
  const models = {};
  for (const raw of modelIds) {
    if (!raw || typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id) continue;
    const key = toOpenCodeModelKey(id);
    models[key] = {
      id,
      name: id,
      modalities: { input: ["text", "image"], output: ["text"] },
    };
  }
  return models;
}

export function buildOpenCodeConfig({
  baseUrl,
  apiKey,
  models = [],
  activeModel,
  subagentModel,
} = {}) {
  const modelsArray = Array.isArray(models) ? models.filter(Boolean) : [];
  const normalizedBaseUrl = String(baseUrl || "").endsWith("/v1")
    ? String(baseUrl)
    : `${String(baseUrl || "").replace(/\/$/, "")}/v1`;
  const keyToUse = apiKey || "sk_9router";
  const active = activeModel || modelsArray[0] || "";
  const sub = subagentModel || active;
  const providerModels = buildOpenCodeProviderModels(modelsArray);

  const config = {
    $schema: "https://opencode.ai/config.json",
    provider: {
      "9router": {
        npm: "@ai-sdk/openai-compatible",
        name: "420router",
        options: {
          baseURL: normalizedBaseUrl,
          apiKey: keyToUse,
        },
        models: providerModels,
      },
    },
  };

  if (active) config.model = `9router/${toOpenCodeModelKey(active)}`;
  if (sub) {
    config.agent = {
      explorer: {
        description: "Fast explorer subagent for codebase exploration",
        mode: "subagent",
        model: `9router/${toOpenCodeModelKey(sub)}`,
      },
    };
  }
  return config;
}

export function listedOpenCodeModels(providerEntry) {
  const map = providerEntry?.models || {};
  return Object.entries(map).map(([key, value]) => {
    if (value && typeof value === "object" && value.id) return value.id;
    return key.includes("-") && !key.includes("/") ? key.replace(/^([a-z]+)-/, "$1/") : key;
  });
}
