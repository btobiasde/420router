export const GROK_MODEL_KEY = "9router";

export function getGrokHomeDir(homedir, grokHomeEnv) {
  if (grokHomeEnv && String(grokHomeEnv).trim()) return String(grokHomeEnv).trim();
  return `${homedir}/.grok`;
}

export function normalizeGrokBaseUrl(baseUrl) {
  const url = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!url) return url;
  return url.endsWith("/v1") ? url : `${url}/v1`;
}

export function has9RouterGrokConfig(config) {
  const entry = config?.model?.[GROK_MODEL_KEY];
  return !!(entry && (entry.base_url || entry.baseUrl));
}

export function apply9RouterGrokConfig(config, { baseUrl, apiKey, model }) {
  const next = {
    ...(config || {}),
    models: { ...((config && config.models) || {}) },
    model: { ...((config && config.model) || {}) },
  };

  next.models.default = GROK_MODEL_KEY;
  next.model[GROK_MODEL_KEY] = {
    name: "420router",
    description: "Routed through 420router",
    model: model || "xai/grok-4",
    base_url: normalizeGrokBaseUrl(baseUrl),
    api_key: apiKey,
    api_backend: "chat_completions",
  };

  return next;
}

export function remove9RouterGrokConfig(config) {
  const next = {
    ...(config || {}),
    models: { ...((config && config.models) || {}) },
    model: { ...((config && config.model) || {}) },
  };

  delete next.model[GROK_MODEL_KEY];
  if (Object.keys(next.model).length === 0) delete next.model;
  if (next.models.default === GROK_MODEL_KEY) delete next.models.default;
  if (Object.keys(next.models).length === 0) delete next.models;

  return next;
}

export function buildGrokManualConfig({ baseUrl, apiKey, model }) {
  const normalized = normalizeGrokBaseUrl(baseUrl);
  const modelId = model || "xai/grok-4";
  return `# 420router configuration for Grok CLI
# File: ~/.grok/config.toml
# After saving, run: grok
# Switch model in TUI: /model 9router

[models]
default = "${GROK_MODEL_KEY}"

[model.${GROK_MODEL_KEY}]
name = "420router"
description = "Routed through 420router"
model = "${modelId}"
base_url = "${normalized}"
api_key = "${apiKey}"
api_backend = "chat_completions"
`;
}
