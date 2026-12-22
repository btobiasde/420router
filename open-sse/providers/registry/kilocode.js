export default {
  id: "kilocode",
  priority: 70,
  alias: "kc",
  uiAlias: "kc",
  display: {
    name: "Kilo Code",
    icon: "code",
    color: "#FF6B35",
    textIcon: "KC",
    website: "https://kilocode.ai",
    notice: {
      signupUrl: "https://kilocode.ai",
    },
  },
  category: "oauth",
  hasFree: true,
  passthroughModels: true,
  thinkingConfig: {
    options: ["auto", "none", "low", "medium", "high"],
    defaultMode: "auto",
  },
  transport: {
    baseUrl: "https://api.kilo.ai/api/openrouter/chat/completions",
    headers: {},
    auth: {
      combined: true,
      header: "Authorization",
      scheme: "bearer",
      hooks: [
        "kilocodeOrg",
      ],
    },
    usage: {
      profileUrl: "https://api.kilo.ai/api/profile",
      balanceUrl: "https://api.kilo.ai/api/profile/balance",
    },
  },
  models: [
    { id: "kilo-auto/free", name: "Auto Free" },
    { id: "kilo-auto/efficient", name: "Auto Efficient" },
    { id: "anthropic/claude-opus-5", name: "Claude Opus 5" },
    { id: "anthropic/claude-sonnet-5", name: "Claude Sonnet 5" },
    { id: "openai/gpt-5.6-sol", name: "GPT-5.6 Sol" },
    { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash" },
    { id: "z-ai/glm-5.3", name: "GLM 5.3" },
    { id: "z-ai/glm-5.3-flash", name: "GLM 5.3 Flash" },
    { id: "moonshotai/kimi-k3", name: "Kimi K3" },
    { id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
    { id: "nex-agi/nex-n2.5-pro:free", name: "Nex-N2.5 Pro (free)" },
    { id: "nex-agi/nex-n2.5-mini:free", name: "Nex-N2.5 Mini (free)" },
  ],
  // Kilo Code proxies the OpenRouter catalog (334 models at time of writing),
  // so the hardcoded list above is only a fallback. Surfacing the full catalog
  // requires a fetcher + passthroughModels (set above), matching how openrouter.js is set up.
  // Without these, only the 8 hardcoded models appear in the combo model picker,
  // hiding dynamic models like cohere/north-mini-code:free and poolside/laguna-m.1:free.
  modelsFetcher: { url: "https://api.kilo.ai/api/gateway/models", type: "openrouter-free" },
  oauth: {
    apiBaseUrl: "https://api.kilo.ai",
    initiateUrl: "https://api.kilo.ai/api/device-auth/codes",
    pollUrlBase: "https://api.kilo.ai/api/device-auth/codes",
  },
  features: {
    usage: true,
    usageApikey: true,
  },
};
