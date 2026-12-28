import { effortProvider, gatewayLevels, mapGatewayEffort } from "../config/gatewayEffort.js";
import { getThinkingLevels } from "../providers/thinkingLevels.js";
import { budgetToLevel } from "../translator/concerns/thinking.js";

const ORDER = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
const rank = (level) => ORDER.indexOf(level);

/** The stricter of two caps; either may be missing. */
export function lowerCap(a, b) {
  if (rank(a) < 0) return rank(b) < 0 ? null : b;
  return rank(b) < 0 || rank(a) <= rank(b) ? a : b;
}

/**
 * Lower a requested effort to a cap. Lower requests, "none" and "auto" stay as
 * they are. Upstreams that lack the capped level would round it up (OpenScale
 * runs xhigh as max), so the highest level they have below the cap is used.
 * @returns {{ mode: "level", level: string }|null} the new effort, null to leave it alone
 */
export function capEffort(cfg, cap, { provider, model, baseUrl = null }) {
  if (!cfg || rank(cap) < 0) return null;
  const asked = cfg.mode === "level" ? cfg.level : cfg.mode === "budget" ? budgetToLevel(cfg.budget) : null;
  if (rank(asked) < 0) return null;
  const wanted = rank(asked) > rank(cap) ? cap : asked;

  const gateway = gatewayLevels(effortProvider(provider, baseUrl), model);
  // A custom node takes any level; the levels guessed from the model name do not bind it.
  const levels = gateway || (String(provider || "").startsWith("openai-compatible-") ? null : getThinkingLevels(provider, model, baseUrl));
  const sent = gateway ? mapGatewayEffort(wanted, gateway) : wanted;
  let level = wanted;
  if (levels && (rank(sent) > rank(cap) || (wanted === cap && !levels.includes(cap)))) {
    const ranked = levels.filter((entry) => rank(entry) >= 0).sort((a, b) => rank(a) - rank(b));
    level = ranked.filter((entry) => rank(entry) <= rank(cap)).at(-1) || ranked[0] || wanted;
  }
  return level === asked ? null : { mode: "level", level };
}
