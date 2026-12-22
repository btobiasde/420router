/**
 * Client model remapping.
 *
 * Cursor IDE, Claude Code, and combo members often send unprefixed or
 * dotted ids ("claude-4.5-sonnet", "gemini-3.8-flash", "kimi-k2.5",
 * "grok-4.6", "sonnet"). Without a provider prefix 9Router used to infer
 * anthropic/openai and fail with "no credentials". Map those names onto
 * the providers that serve them.
 */

const CODEX_SOL = { provider: "codex", model: "gpt-5.6-sol" };
const CODEX_TERRA = { provider: "codex", model: "gpt-5.6-terra" };
const CODEX_LUNA = { provider: "codex", model: "gpt-5.6-luna" };
const CODEX_ASTRA = { provider: "codex", model: "gpt-6-astra" };
// Built-in alias targets. Version upgrades (claude-opus-5 -> claude-opus-5-5
// etc.) are NOT hardcoded here: they live as user rules in kv.modelAliases,
// which getModelInfo consults before this table, so they stay switchable.
const CLAUDE_SONNET = { provider: "claude", model: "claude-sonnet-5" };
const CLAUDE_OPUS = { provider: "claude", model: "claude-opus-5" };
const CLAUDE_FABLE = { provider: "claude", model: "claude-fable-5-2" };
const CLAUDE_HAIKU = { provider: "claude", model: "claude-haiku-5-5" };
const GEMINI_FLASH = { provider: "gemini", model: "gemini-3.8-flash" };

const EXACT = {
  "gpt-6-astra": CODEX_ASTRA,
  "gpt-6-astra-pro": { provider: "codex", model: "gpt-6-astra-pro" },
  "gpt-5.6-sol": CODEX_SOL,
  "gpt-5.6-sol-fast": CODEX_SOL,
  "gpt-5.6-terra": CODEX_TERRA,
  "gpt-5.6-terra-fast": CODEX_TERRA,
  "gpt-5.6-luna": CODEX_LUNA,
  "gpt-5.6-luna-fast": CODEX_LUNA,
  "gpt-5.3-codex": CODEX_SOL,
  "gpt-5.2-codex": CODEX_SOL,
  "gpt-5.2": CODEX_SOL,
  "gpt-5": CODEX_SOL,
  "gpt-4o": CODEX_SOL,
  "gpt-4o-mini": CODEX_SOL,
  "gpt-4.1": CODEX_SOL,
  "gpt-4": CODEX_SOL,
  o1: CODEX_SOL,
  o3: CODEX_SOL,
  "o4-mini": CODEX_SOL,
  sonnet: CLAUDE_SONNET,
  opus: CLAUDE_OPUS,
  fable: CLAUDE_FABLE,
  haiku: CLAUDE_HAIKU,
  opusplan: CLAUDE_OPUS,
};

const CURSOR_UPSTREAM = {
  "claude-opus-5": "claude-4.6-opus-max",
  "claude-sonnet-5": "claude-4.5-sonnet",
  "claude-fable-5.1": "claude-4.5-opus-high-thinking",
  "gemini-3.8-flash": "gemini-3-flash-preview",
  "gemini-3.7-flash": "gemini-3-flash-preview",
  "gemini-3.1-pro": "gemini-3-flash-preview",
  "kimi-k3": "kimi-k2.5",
  auto: "default",
};

function stripProviderPrefix(raw) {
  const value = String(raw || "").trim();
  if (!value) return { prefix: "", id: "" };
  const slash = value.indexOf("/");
  if (slash <= 0) return { prefix: "", id: value };
  return { prefix: value.slice(0, slash), id: value.slice(slash + 1) };
}

export function mapClaudeModelId(raw) {
  const k = String(raw || "").toLowerCase();
  // A full claude-<family>-<version> id is what the caller asked for: pass it
  // through. This used to collapse every point release onto the major one
  // (claude-opus-5-5 ran as claude-opus-5, claude-fable-5-2 as claude-opus-5),
  // silently and without a warning.
  if (/^claude-(fable|mythos|opus|sonnet|haiku)-\d[\d.-]*$/.test(k)) return String(raw);
  if (/fable/.test(k)) return "claude-fable-5-2";
  if (/haiku/.test(k)) return "claude-haiku-5-5";
  if (/opus/.test(k) || k === "opusplan") return "claude-opus-5";
  if (/sonnet/.test(k) || k === "sonnet") return "claude-sonnet-5";
  return "claude-sonnet-5";
}

function mapGeminiModelId(raw) {
  const k = String(raw || "").toLowerCase();
  if (k.includes("pro")) return "gemini-3.1-pro-preview";
  if (k.includes("lite")) return "gemini-3.5-flash-lite";
  if (k === "gemini-3.5-flash-medium" || k === "gemini-3.5-flash-low") return k === "gemini-3.5-flash-medium" ? "gemini-3.8-flash" : k;
  return "gemini-3.8-flash";
}

function mapKimiModelId(raw) {
  const k = String(raw || "").toLowerCase();
  if (k.includes("thinking")) return "kimi-k2.5-thinking";
  if (k.includes("k2.6") || k.includes("k2-6")) return "kimi-k2.6";
  if (k.includes("latest")) return "kimi-latest";
  return "kimi-k2.5";
}

function mapGrokModelId(raw) {
  const k = String(raw || "").toLowerCase();
  // Image/video models (grok-imagine-*) are real xAI ids, never collapse them onto the chat model.
  if (k.includes("imagine")) return String(raw);
  if (k.includes("code")) return "grok-code-fast-1";
  if (k.includes("4.20") || k.includes("4.2")) return "grok-4";
  return "grok-4";
}

function looksClaude(id) {
  const k = String(id || "").toLowerCase();
  return k.startsWith("claude") || k === "sonnet" || k === "opus" || k === "haiku" || k === "opusplan";
}

function looksGemini(id) {
  return String(id || "").toLowerCase().startsWith("gemini");
}

function looksKimi(id) {
  return String(id || "").toLowerCase().startsWith("kimi");
}

function looksGrok(id) {
  const k = String(id || "").toLowerCase();
  return k.startsWith("grok") || k.startsWith("cursor-grok") || k.includes("grok");
}

const DASH_PROVIDER_ALIASES = ["kmc", "ocg", "cc", "cx", "cu", "ag", "oc", "gh", "kc"];
const DASH_ALIAS_TO_PROVIDER = {
  cc: "claude",
  cx: "codex",
  cu: "cursor",
  ag: "antigravity",
  oc: "opencode",
  gh: "github",
  kc: "kilocode",
  kmc: "kimi-coding",
  ocg: "opencode-go",
};

const OPENCODE_FREE_IDS = new Set([
  "big-pickle",
  "muse-spark-1.3-contributor-free",
  "muse-spark-1.2-contributor-free",
  "mimo-v2.5-free",
  "deepseek-v4-flash-free",
  "ling-3.0-flash-fin-free",
  "nemotron-3-ultra-free",
  "nemotron-3.5-lightning-free",
]);

function remapDashedProviderAlias(raw) {
  const value = String(raw || "");
  const lower = value.toLowerCase();
  for (const alias of DASH_PROVIDER_ALIASES) {
    const needle = `${alias}-`;
    if (!lower.startsWith(needle)) continue;
    const rest = value.slice(alias.length + 1);
    if (!rest) return null;
    const inner = remapCursorClientModel(`${alias}/${rest}`);
    if (inner) return inner;
    return { provider: DASH_ALIAS_TO_PROVIDER[alias] || alias, model: rest };
  }
  return null;
}

/**
 * When the intended provider has no credentials or is exhausted, pick a
 * backend that still answers. Depth is limited by the chat handler.
 */
export function getExhaustedProviderFallback(provider, model) {
  const p = String(provider || "").toLowerCase();
  const m = String(model || "").toLowerCase();

  // Same-family only. Never rewrite Astra/Claude/Grok into GPT 5.6 Sol.
  if (p === "anthropic") return { provider: "claude", model: mapClaudeModelId(m) };
  if (p === "cursor") {
    if (m === "auto" || m === "default" || /^composer-/.test(m)) return null;
    if (looksClaude(m)) return { provider: "claude", model: mapClaudeModelId(m) };
    if (looksGemini(m)) return GEMINI_FLASH;
    return null;
  }
  return null;
}

export function remapCursorClientModel(modelStr) {
  const { prefix, id } = stripProviderPrefix(modelStr);
  const key = id.toLowerCase();

  if (prefix === "9router") {
    const inner = remapCursorClientModel(id);
    if (inner) return inner;
    if (id.includes("/")) {
      const nested = stripProviderPrefix(id);
      const nestedRemap = remapCursorClientModel(`${nested.prefix}/${nested.id}`);
      if (nestedRemap) return nestedRemap;
      return {
        provider: DASH_ALIAS_TO_PROVIDER[nested.prefix] || nested.prefix,
        model: nested.id,
      };
    }
    return remapDashedProviderAlias(id);
  }

  if (prefix === "opencode") {
    return { provider: "opencode", model: id };
  }

  // Explicit Codex ids must keep the requested model. Rewriting Astra → Sol
  // made every `cx/gpt-6-astra` request silently run GPT 5.6.
  if (prefix === "cx" || prefix === "codex") {
    return null;
  }

  // Explicit Claude ids keep the requested model. Fable and Haiku 5.5 are on
  // the Max plan; rewriting made every `cc/claude-fable-*` silently run as
  // Opus 5 and every `cc/claude-haiku-*` as Sonnet 5 - the same bug as
  // `cx/gpt-6-astra` above.
  if (prefix === "cc" || prefix === "claude") {
    return null;
  }

  if (prefix === "ag" || prefix === "antigravity") {
    if (key === "gemini-3.5-flash-medium") {
      return { provider: "antigravity", model: "gemini-3.5-flash-low" };
    }
    return null;
  }

  if (prefix === "cu" || prefix === "cursor") {
    return { provider: "cursor", model: id || "default" };
  }

  if (prefix === "kc" || prefix === "kilocode") {
    return { provider: "kilocode", model: id || "kilo-auto/free" };
  }

  if (prefix === "kilo-auto") {
    return { provider: "kilocode", model: `kilo-auto/${id}` };
  }

  if (prefix) return null;

  const dashed = remapDashedProviderAlias(id);
  if (dashed) return dashed;

  if (OPENCODE_FREE_IDS.has(key)) return { provider: "opencode", model: id };

  if (key === "auto" || key === "default" || /^composer-/.test(key) || key.startsWith("cursor-")) {
    return { provider: "cursor", model: id };
  }

  if (EXACT[key]) return EXACT[key];
  if (/^gpt-5\.6/.test(key)) {
    if (key.includes("terra")) return CODEX_TERRA;
    if (key.includes("luna")) return CODEX_LUNA;
    return CODEX_SOL;
  }
  if (looksClaude(key)) return { provider: "claude", model: mapClaudeModelId(key) };
  if (looksGemini(key)) return { provider: "gemini", model: mapGeminiModelId(key) };
  if (looksKimi(key)) return { provider: "kimi", model: mapKimiModelId(key) };
  if (looksGrok(key)) return { provider: "xai", model: mapGrokModelId(key) };
  return null;
}

export function resolveCursorUpstreamModelId(modelName) {
  const { id } = stripProviderPrefix(modelName);
  if (!id) return "default";
  if (id.toLowerCase() === "auto") return "default";
  return CURSOR_UPSTREAM[id] || CURSOR_UPSTREAM[id.toLowerCase()] || id;
}
