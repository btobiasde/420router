// Re-export from open-sse with localDb integration
import { getModelAliases, getComboByName, getProviderNodes, getProviderConnections } from "@/lib/localDb";
import { parseModel as parseModelCore, resolveModelAliasFromMap, getModelInfoCore } from "open-sse/services/model.js";
import REGISTRY from "open-sse/providers/registry/index.js";
import { remapCursorClientModel } from "open-sse/utils/cursorIdeModels.js";
import { activeSteps } from "@/lib/combos/steps.js";
import { parseSuffix } from "open-sse/translator/concerns/thinkingUnified.js";

// Local provider alias overrides (HMR-friendly, applied on top of open-sse map)
const LOCAL_PROVIDER_ALIASES = {
  xmtp: "xiaomi-tokenplan",
  "xiaomi-tokenplan": "xiaomi-tokenplan",
};

const RESERVED_PROVIDER_PREFIXES = new Set(Object.keys(LOCAL_PROVIDER_ALIASES));
for (const entry of REGISTRY) {
  RESERVED_PROVIDER_PREFIXES.add(entry.id);
  if (entry.alias) RESERVED_PROVIDER_PREFIXES.add(entry.alias);
  for (const alias of entry.aliases || []) RESERVED_PROVIDER_PREFIXES.add(alias);
}

export function parseModel(modelStr) {
  const parsed = parseModelCore(modelStr);
  if (parsed?.providerAlias && LOCAL_PROVIDER_ALIASES[parsed.providerAlias]) {
    return { ...parsed, provider: LOCAL_PROVIDER_ALIASES[parsed.providerAlias] };
  }
  return parsed;
}

/**
 * Resolve model alias from localDb
 */
export async function resolveModelAlias(alias) {
  const aliases = await getModelAliases();
  return resolveModelAliasFromMap(alias, aliases);
}

/**
 * Apply a user rewrite rule for an exact model name, or null when none matches.
 * Rules are "<from> -> <provider>/<model>". A rule pointing back at its own
 * key would loop through getModelInfo, so the target is resolved as-is.
 */
export async function resolveUserRule(name) {
  const key = String(name || "").trim();
  if (!key) return null;
  let aliases;
  try {
    aliases = await getModelAliases();
  } catch {
    return null;
  }
  if (!aliases || !Object.prototype.hasOwnProperty.call(aliases, key)) return null;
  const hit = resolveModelAliasFromMap(key, aliases);
  if (!hit?.provider || !hit?.model) return null;
  const node = await findNodeByPrefix(hit.provider);
  return { ...hit, provider: node?.id || hit.provider, rule: key };
}

// Provider-node prefixes are user-defined. They must not override built-in
// provider ids/aliases such as `cf`, `cloudflare-ai`, `openai`, or `hf`.
async function findNodeByPrefix(prefix) {
  if (!prefix || RESERVED_PROVIDER_PREFIXES.has(prefix)) return null;
  for (const type of ["openai-compatible", "anthropic-compatible", "custom-embedding"]) {
    const node = (await getProviderNodes({ type })).find((entry) => entry.prefix === prefix);
    if (node) return node;
  }
  return null;
}

/**
 * Get full model info (parse or resolve)
 */
export function comboLookupName(modelStr) {
  let name = String(modelStr || "").trim();
  if (name.toLowerCase().startsWith("9router/")) name = name.slice("9router/".length);
  const { cleanModel } = parseSuffix(name);
  return cleanModel || name;
}

/**
 * @param {string} modelStr
 * @param {{ literal?: boolean }} options - literal: skip the user's rewrite rules, for a
 *   combo step with chosen accounts (a rule would move it to a provider without them)
 */
export async function getModelInfo(modelStr, { literal = false } = {}) {
  const { cleanModel: stripped } = parseSuffix(String(modelStr || "").trim());
  const raw = stripped || String(modelStr || "").trim();
  const comboName = comboLookupName(raw);
  if (comboName && !comboName.includes("/")) {
    const combo = await getComboByName(comboName);
    if (combo) return { provider: null, model: comboName };
  }

  // User rewrite rules (kv scope `modelAliases`) run BEFORE the built-in client
  // remap, otherwise the hardcoded table catches a name before the user's own
  // rule is ever consulted (e.g. `claude-opus-5` could not be lifted to
  // `claude-opus-5-5`). Matching is exact on the requested name: a prefixed
  // id like `cc/claude-opus-5` is only rewritten by a rule for that exact key,
  // so pinning an old version on purpose stays possible.
  const ruled = literal ? null : await resolveUserRule(raw);
  if (ruled) return ruled;

  const remapped = remapCursorClientModel(raw);
  if (remapped) return remapped;

  const parsed = parseModel(raw);

  if (!parsed.isAlias) {
    const node = await findNodeByPrefix(parsed.providerAlias);
    if (node) return { provider: node.id, model: parsed.model };
    return {
      provider: parsed.provider,
      model: parsed.model
    };
  }

  // Check if this is a combo name before resolving as alias
  // This prevents combo names from being incorrectly routed to providers
  const combo = await getComboByName(parsed.model);
  if (combo) {
    // Return null provider to signal this should be handled as combo
    // The caller (handleChat) will detect this and handle it as combo
    return { provider: null, model: parsed.model };
  }

  return fallbackToClaudeOAuth(await getModelInfoCore(modelStr, getModelAliases));
}

/**
 * Check if model is a combo and get models list
 * @returns {Promise<string[]|null>} Array of models or null if not a combo
 */
export async function getComboModels(modelStr) {
  const name = comboLookupName(modelStr);
  // Only check if it's not in provider/model format
  if (!name || name.includes("/")) return null;

  const combo = await getComboByName(name);
  if (combo && combo.models && combo.models.length > 0) {
    return combo.models;
  }
  return null;
}

/** Steps of a combo that are switched on, or null when it has none stored. */
export async function getComboSteps(modelStr) {
  const name = comboLookupName(modelStr);
  if (!name || name.includes("/")) return null;
  const steps = (await getComboByName(name))?.steps;
  return steps?.length ? activeSteps(steps) : null;
}

// A bare `claude-*` id infers provider "anthropic" (API key). When no anthropic
// connection is active but a Claude OAuth connection is, use "claude" instead of
// failing with "No active credentials for provider: anthropic" (same idea as the
// Codex-only gpt-* rules in open-sse/services/model.js).
async function fallbackToClaudeOAuth(info) {
  if (info?.provider !== "anthropic") return info;
  const hasActive = async (provider) =>
    (await getProviderConnections({ provider, isActive: true })).length > 0;
  if (await hasActive("anthropic")) return info;
  if (!(await hasActive("claude"))) return info;
  return { ...info, provider: "claude" };
}
