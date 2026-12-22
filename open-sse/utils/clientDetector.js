/**
 * Detect CLI tool identity from request headers/body.
 * Used to determine if a request can be passed through losslessly.
 */

const NATIVE_PAIRS = {
  claude: ["claude", "anthropic"],
  "gemini-cli": ["gemini-cli"],
  antigravity: ["antigravity"],
  codex: ["codex"],
};

export const CLIENT_TOOL_LABELS = {
  cursor: "Cursor",
  kilocode: "Kilo Code",
  claude: "Claude Code",
  opencode: "OpenCode",
  codex: "Codex CLI",
  "github-copilot": "Copilot",
  "gemini-cli": "Gemini CLI",
  grok: "Grok",
  antigravity: "Antigravity",
  "deepseek-tui": "DeepSeek",
  probe: "Probe",
};

export const CLIENT_TOOL_TO_PROVIDER = {
  cursor: "cursor",
  claude: "claude",
  opencode: "opencode",
  codex: "codex",
  "github-copilot": "github",
  "gemini-cli": "gemini",
  grok: "xai",
  antigravity: "antigravity",
};

export function clientToolLabel(tool) {
  if (!tool) return null;
  return CLIENT_TOOL_LABELS[tool] || tool;
}

const REQUESTED_PREFIX_TO_PROVIDER = {
  cu: "cursor",
  cursor: "cursor",
  cc: "claude",
  claude: "claude",
  cx: "codex",
  codex: "codex",
  oc: "opencode",
  opencode: "opencode",
  ag: "antigravity",
  antigravity: "antigravity",
  gh: "github",
  github: "github",
  mmf: "mimo-free",
  "mimo-free": "mimo-free",
  kc: "kilocode",
  kilocode: "kilocode",
};

function splitRequestedModel(modelStr) {
  const raw = String(modelStr || "").trim();
  if (!raw) return { prefix: "", id: "" };
  const lower = raw.toLowerCase();
  const slash = lower.indexOf("/");
  if (slash <= 0) return { prefix: "", id: lower };
  return { prefix: lower.slice(0, slash), id: lower.slice(slash + 1) };
}

export function inferClientFromModel(modelStr) {
  const { prefix, id } = splitRequestedModel(modelStr);
  if (!prefix && !id) return null;

  if (prefix === "cu" || prefix === "cursor" || id.startsWith("composer-") || id.startsWith("cursor-grok")) {
    return "cursor";
  }
  if (prefix === "9router") return inferClientFromModel(id);
  if (prefix === "oc" || prefix === "opencode") return "opencode";
  if (prefix === "cc" || prefix === "claude") return "claude";
  if (prefix === "cx" || prefix === "codex") return "codex";
  if (prefix === "ag" || prefix === "antigravity") return "antigravity";
  if (!prefix && (/^composer-/.test(id) || id === "auto" || id === "default")) return "cursor";
  return null;
}

/**
 * Provider the user/client asked for (cu/auto → cursor), not the remapped backend.
 * Combo names like "free" return null so the routed member provider is shown.
 */
export function inferRequestedProvider(modelStr) {
  let { prefix, id } = splitRequestedModel(modelStr);
  if (prefix === "9router") {
    const inner = splitRequestedModel(id);
    prefix = inner.prefix;
    id = inner.id;
  }
  if (prefix && REQUESTED_PREFIX_TO_PROVIDER[prefix]) return REQUESTED_PREFIX_TO_PROVIDER[prefix];
  if (!prefix && (id === "auto" || id === "default" || /^composer-/.test(id) || id.startsWith("cursor-grok"))) {
    return "cursor";
  }
  return null;
}

export function displayProviderForRequest({ requestedModel, clientTool, provider, displayProvider } = {}) {
  if (displayProvider) return displayProvider;
  return inferRequestedProvider(requestedModel) || provider || "";
}

export function detectClientTool(headers = {}, body = {}, requestedModel = "") {
  const ua = (headers["user-agent"] || headers["User-Agent"] || "").toLowerCase();
  const xApp = (headers["x-app"] || headers["X-App"] || "").toLowerCase();
  const openaiIntent = (headers["openai-intent"] || "").toLowerCase();
  const originator = (headers["originator"] || headers["Originator"] || "").toLowerCase();

  if (body.userAgent === "antigravity") return "antigravity";
  if (ua.includes("cursor")) return "cursor";
  if (ua.includes("kilocode") || ua.includes("kilo-code") || ua.includes("kilo/")) return "kilocode";
  if (ua.includes("opencode")) return "opencode";
  if (ua.includes("grok-") || ua.includes("grok/")) return "grok";
  if (ua.includes("githubcopilotchat") || openaiIntent === "conversation-panel") return "github-copilot";
  if (ua.includes("claude-cli") || ua.includes("claude-code") || xApp === "cli") return "claude";
  if (ua.includes("gemini-cli")) return "gemini-cli";
  // Codex CLI/Desktop — codex-tui is the current Rust CLI, codex-cli/codex_cli(_rs) legacy;
  // Codex Desktop identifies via UA "Codex Desktop" or originator "codex_work_desktop"
  if (ua.includes("codex-tui") || ua.includes("codex-cli") || ua.includes("codex_cli") ||
      ua.includes("codex desktop") || originator.startsWith("codex_")) return "codex";
  if (ua.includes("deepseek-tui")) return "deepseek-tui";

  return inferClientFromModel(requestedModel || body.model);
}

/**
 * Check if this CLI tool + provider pair should be passed through losslessly.
 * @param {string|null} clientTool - Result of detectClientTool()
 * @param {string} provider        - Provider ID (e.g. "claude", "gemini-cli")
 */
export function isNativePassthrough(clientTool, provider) {
  if (!clientTool) return false;
  const nativeProviders = NATIVE_PAIRS[clientTool];
  if (!nativeProviders) return false;
  // Support anthropic-compatible-* variants
  const normalizedProvider = provider.startsWith("anthropic-compatible")
    ? "anthropic"
    : provider;
  return nativeProviders.includes(normalizedProvider);
}
