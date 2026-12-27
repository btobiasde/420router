// Match the upstream, not the user-selected node prefix or display name.
const CHAT_HOSTS = new Map([
  ["api.openscale.so", "openscale"],
  ["openrouter.ai", "openrouter"],
  ["api.deepseek.com", "deepseek"],
]);

export function effortProvider(provider, baseUrl) {
  if (!baseUrl || !provider?.startsWith("openai-compatible-")) return provider;
  try {
    return CHAT_HOSTS.get(new URL(baseUrl).hostname) || provider;
  } catch {
    return provider;
  }
}

const FLASH = ["none", "low", "high", "max"];
const HIGH_MAX = ["none", "high", "max"];
const ALWAYS_ON = ["low", "high", "max"];
const EXTENDED = ["low", "medium", "high", "xhigh", "max"];
const OPENROUTER_V4 = ["none", "high", "xhigh"];
export const GATEWAY_EFFORT_LEVELS = ["none", "minimal", ...EXTENDED];
const OPENSCALE_LEVELS = new Map([
  ["qwen3.8-27b", ["none", "low", "medium", "xhigh"]],
  ["qwen4-35b-abliterated", ["none", "low", "high", "xhigh", "max"]],
  ["kimi-k3.1-pro", ["none", "low", "medium", "high"]],
  ["kimi-k3.1-pro-abliterated", ALWAYS_ON],
  ["ergo-1.0", EXTENDED],
  ["minimax-m4", EXTENDED],
  ["muse-ember-1.1", ["minimal", ...EXTENDED]],
]);

// The same weights can have different effort enums depending on the gateway.
export function gatewayLevels(provider, model) {
  const id = String(model || "").split("/").pop().split(":")[0].toLowerCase();
  if (provider === "openscale") {
    if (/^deepseek-v4\.1-flash(?:-|$)/.test(id)) return FLASH;
    if (/^glm-5\.3(?:-|$)/.test(id)) return ALWAYS_ON;
    return OPENSCALE_LEVELS.get(id) || null;
  }
  if (provider === "openrouter") {
    if (id === "deepseek-v4-flash" || id === "deepseek-v4-pro") return OPENROUTER_V4;
    if (/^deepseek-v4(?:\.1-flash(?:-|$)|-flash-|-pro-)/.test(id)) return FLASH;
  }
  if (provider === "deepseek" && /^deepseek-(?:flash|v4(?:\.1)?-(?:pro|flash))(?:-|$)/.test(id)) return FLASH;
  if (provider === "opencode-go") {
    if (/^deepseek-(?:flash|v4\.1-flash)(?:-|$)/.test(id)) return FLASH;
    if (id === "deepseek-v4-pro") return HIGH_MAX;
  }
  return null;
}

export function mapGatewayEffort(level, levels) {
  if (!levels) return level === "ultra" ? "max" : level;
  if (levels.includes(level)) return level;
  if (level === "none" || level === "minimal" || level === "low") return levels.find((item) => item !== "none");
  if (level === "medium" || level === "high") return levels.includes("high") ? "high" : levels.at(-1);
  if (level === "xhigh" || level === "max" || level === "ultra") return levels.at(-1);
  return level;
}
