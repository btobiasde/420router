// Provider icon paths under /public/providers.
// Alias related brands; session-cache 404s so one miss never spams again.

const ICON_ALIASES = {
  "perplexity-agent": "perplexity",
  "gitlab-duo": "gitlab",
  "vercel-ai-gateway": "vercel",
  "ollama-search": "ollama",
  // MiniMax Code rides the existing MiniMax brand mark
  "minimax-code": "minimax",
  "minimax-code-global": "minimax",
  // Zen is the same opencode.ai brand
  "opencode-zen": "opencode",
  // Aliases generated from providerIds.data.js that have no mark of their own
  mm: "minimax",
  mmg: "minimax",
  ocz: "opencode",
  // Web-cookie variants ride their brand's existing mark
  "deepseek-web": "deepseek",
  "muse-web": "muse",
  "gemini-web": "gemini",
  "chatgpt-web": "openai",
  // CodeBuddy ships only an SVG mark
  "codebuddy": "codebuddy.svg",
};

// Files that live in /public/providers as SVG only (no PNG).
const SVG_ONLY_IDS = new Set(["codebuddy", "codewhale", "pi", "smelt", "kimchi"]);

// Provider ids without a mark of their own fall back to a generic icon.
const FALLBACK_ICONS = {
  "chatgpt-web": "openai",
  "deepseek-web": "deepseek",
  "gemini-web": "gemini",
  "muse-web": "muse",
  "ollama-search": "ollama",
  glm2api: "glm",
  "selfhosted-stt": "openai",
  "selfhosted-tts": "openai",
};

// Provider ids without any icon file: the text tile is used without a request.
const NO_ICON_IDS = new Set(["aider", "runcrate", "rc", "synthetic", "syn"]);

// Runtime only - first 404 remembers id for the whole session
const failedIds = new Set();

const NODE_ICON_DOMAINS = [
  ["openscale.so", "openscale.png"],
  ["deeprelay.ai", "deeprelay.png"],
  ["inferdex.dev", "inferdex.png"],
  ["subq.ai", "subq.png"],
  ["malibu.tech", "malibu.png"],
  ["hetzner.com", "hetzner.png"],
  ["codefast.app", "codefast.png"],
  ["apivolta.com", "apivolta.png"],
];

const nodeIconFiles = new Map();

export function nodeIconFile(baseUrl) {
  if (!baseUrl || typeof baseUrl !== "string") return null;
  let host;
  try {
    host = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  const match = NODE_ICON_DOMAINS.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
  return match ? match[1] : null;
}

export function rememberNodeIcons(nodes) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || !node.id.trim()) continue;
    const file = nodeIconFile(node.baseUrl);
    if (file) nodeIconFiles.set(node.id.trim().toLowerCase(), file);
  }
}

function normalizeId(providerId) {
  if (!providerId || typeof providerId !== "string") return "";
  return providerId.trim().toLowerCase();
}

/** Resolve icon file id (after alias). Empty if previously failed this session. */
export function resolveProviderIconId(providerId) {
  const id = normalizeId(providerId);
  if (!id) return "";
  if (failedIds.has(id)) return "";
  const aliased = ICON_ALIASES[id] || id;
  if (failedIds.has(aliased)) return "";
  return aliased;
}

/** Path for a file id or bare provider id. Null when previously failed. */
export function getProviderIconSrc(providerId) {
  const id = normalizeId(providerId);
  if (!id) return null;

  const nodeFile = nodeIconFiles.get(id);
  if (nodeFile && !failedIds.has(id)) return `/providers/${nodeFile}`;

  if (id.startsWith("openai-compatible-")) {
    const rest = id.slice("openai-compatible-".length);
    return rest.startsWith("responses") ? "/providers/oai-r.png" : "/providers/oai-cc.png";
  }
  if (id.startsWith("anthropic-compatible-")) return "/providers/anthropic-m.png";
  if (id.startsWith("custom-embedding-")) return "/providers/selfhosted-embedding.png";

  if (/\.(png|svg)$/i.test(id)) {
    const file = id.slice(id.lastIndexOf("/") + 1);
    return file && id === `/providers/${file}` && !failedIds.has(file) ? `/providers/${file}` : null;
  }

  if (SVG_ONLY_IDS.has(id)) {
    if (failedIds.has(id)) return null;
    return `/providers/${id}.svg`;
  }
  if (NO_ICON_IDS.has(id)) return null;

  const fallback = FALLBACK_ICONS[id];
  if (fallback) {
    return failedIds.has(id) ? null : `/providers/${fallback}.png`;
  }

  const resolved = resolveProviderIconId(id);
  return resolved ? `/providers/${resolved}.png` : null;
}

/** Call from img onError so later mounts skip the request. */
export function markProviderIconMissing(providerId) {
  const id = normalizeId(providerId);
  if (!id) return;
  if (/\.(png|svg)$/i.test(id)) {
    failedIds.add(id);
    return;
  }
  if (SVG_ONLY_IDS.has(id)) {
    failedIds.add(id);
    failedIds.add(`${id}.svg`);
    return;
  }
  if (NO_ICON_IDS.has(id)) return;
  failedIds.add(id);
  const aliased = ICON_ALIASES[id];
  if (aliased) failedIds.add(aliased);
}
