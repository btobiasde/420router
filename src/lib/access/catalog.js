export const PROVIDERS = [
  { id: "claude", label: "Claude", hint: "Claude Code and cc/ models" },
  { id: "codex", label: "Codex", hint: "Codex and cx/ models" },
  { id: "cursor", label: "Cursor", hint: "Native Cursor models (cu/)" },
  { id: "opencode", label: "OpenCode", hint: "OpenCode pool (oc/)" },
  { id: "opencode-go", label: "OpenCode Go", hint: "OpenCode Go workspace" },
  { id: "openrouter", label: "OpenRouter", hint: "OpenRouter models" },
  { id: "kilocode", label: "Kilo", hint: "Kilo Code" },
  { id: "antigravity", label: "Antigravity", hint: "Google AI Pro and Ultra (ag/)" },
  { id: "gemini-cli", label: "Gemini CLI", hint: "Gemini CLI OAuth (gc/)" },
  { id: "gemini", label: "Gemini API", hint: "AI Studio key" },
  { id: "github", label: "GitHub", hint: "GitHub models" },
  { id: "ollama", label: "Ollama", hint: "Remote Ollama" },
  { id: "ollama-local", label: "Ollama local", hint: "Local Ollama" },
];

const MILLION = 1_000_000;

function blockedExcept(allow) {
  const limits = {};
  for (const provider of PROVIDERS) limits[provider.id] = allow[provider.id] ?? 0;
  return limits;
}

export const PLAN_PRESETS = [
  {
    id: "claude-2m",
    name: "Claude 2M",
    blurb: "Light Claude Code use. Other pools are off.",
    tokenLimit: 2 * MILLION,
    providerLimits: blockedExcept({ claude: 2 * MILLION }),
  },
  {
    id: "claude-8m",
    name: "Claude 8M",
    blurb: "Regular Claude Code use. Other pools are off.",
    tokenLimit: 8 * MILLION,
    providerLimits: blockedExcept({ claude: 8 * MILLION }),
  },
  {
    id: "codex-3m",
    name: "Codex 3M",
    blurb: "Codex only, including cx/ models.",
    tokenLimit: 3 * MILLION,
    providerLimits: blockedExcept({ codex: 3 * MILLION }),
  },
  {
    id: "cursor",
    name: "Cursor",
    blurb: "For the Cursor app. It spends the Claude and Codex pools. Other pools are off.",
    tokenLimit: 6 * MILLION,
    providerLimits: blockedExcept({ claude: 4 * MILLION, codex: 2 * MILLION, cursor: 2 * MILLION }),
  },
  {
    id: "coding",
    name: "Coding",
    blurb: "Claude, Codex, and a small native Cursor pool.",
    tokenLimit: 12 * MILLION,
    providerLimits: blockedExcept({ claude: 8 * MILLION, codex: 3 * MILLION, cursor: 1 * MILLION }),
  },
  {
    id: "opencode",
    name: "OpenCode",
    blurb: "OpenCode and OpenCode Go share one cap. Other pools are off.",
    tokenLimit: 4 * MILLION,
    providerLimits: blockedExcept({ opencode: 4 * MILLION, "opencode-go": 4 * MILLION }),
  },
  {
    id: "google-5m",
    name: "Google 5M",
    blurb: "Antigravity only, for Google AI Pro. Gemini CLI and AI Studio are off.",
    tokenLimit: 5 * MILLION,
    providerLimits: blockedExcept({ antigravity: 5 * MILLION }),
  },
  {
    id: "openrouter-2m",
    name: "OpenRouter 2M",
    blurb: "OpenRouter only.",
    tokenLimit: 2 * MILLION,
    providerLimits: blockedExcept({ openrouter: 2 * MILLION }),
  },
  {
    id: "unlimited",
    name: "Unlimited",
    blurb: "No monthly cap and no pool cap.",
    tokenLimit: null,
    providerLimits: {},
  },
  {
    id: "paused",
    name: "Paused",
    blurb: "Blocks every request until the plan changes.",
    tokenLimit: 0,
    providerLimits: blockedExcept({}),
  },
];

export const TOTAL_CHIPS = [1, 2, 3, 5, 8, 12, 20].map((millions) => millions * MILLION);

export function formatTokens(value) {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  if (abs >= MILLION && abs % 100_000 === 0) {
    const millions = abs / MILLION;
    const text = Number.isInteger(millions) ? String(millions) : millions.toFixed(1);
    return `${n < 0 ? "-" : ""}${text}M`;
  }
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatPeriod(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}

export function formatReset(iso) {
  if (!iso) return "";
  const start = new Date(iso);
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return next.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function providerLabel(id) {
  return PROVIDERS.find((provider) => provider.id === id)?.label || id;
}

export function capLabel(cap) {
  if (cap == null) return "Unlimited";
  if (cap === 0) return "Off";
  return formatTokens(cap);
}

export function statesFromLimits(limits) {
  const source = limits || {};
  const ids = [...PROVIDERS.map((provider) => provider.id)];
  for (const id of Object.keys(source)) {
    if (!ids.includes(id)) ids.push(id);
  }
  const states = {};
  for (const id of ids) {
    if (!Object.prototype.hasOwnProperty.call(source, id)) {
      states[id] = { mode: "open", amount: "" };
    } else if (Number(source[id]) === 0) {
      states[id] = { mode: "off", amount: "" };
    } else {
      states[id] = { mode: "cap", amount: String(source[id]) };
    }
  }
  return states;
}

export function limitsFromStates(states) {
  const out = {};
  for (const [id, state] of Object.entries(states || {})) {
    if (!state || state.mode === "open") continue;
    out[id] = state.mode === "off" ? 0 : Number(state.amount);
  }
  return out;
}

export function presetByName(name) {
  const key = String(name || "").trim().toLowerCase();
  return PLAN_PRESETS.find((preset) => preset.name.toLowerCase() === key) || null;
}

export function includedProviders(caps) {
  if (!caps) return { openAll: true, paused: false, included: [], blocked: [] };
  if (caps.tokenLimit === 0) {
    return { openAll: false, paused: true, included: [], blocked: PROVIDERS.map((provider) => provider.id) };
  }
  const limits = caps.providerLimits || {};
  const included = [];
  const blocked = [];
  const known = new Set();
  for (const provider of PROVIDERS) {
    known.add(provider.id);
    if (limits[provider.id] === 0) blocked.push(provider.id);
    else included.push({
      id: provider.id,
      cap: Object.prototype.hasOwnProperty.call(limits, provider.id) ? limits[provider.id] : null,
    });
  }
  for (const id of Object.keys(limits)) {
    if (known.has(id)) continue;
    if (limits[id] === 0) blocked.push(id);
    else included.push({ id, cap: limits[id] });
  }
  const openAll = caps.tokenLimit == null && blocked.length === 0 && included.every((item) => item.cap == null);
  return { openAll, paused: false, included, blocked };
}

function allowPool(caps, id) {
  if (!caps || caps.tokenLimit === 0) return false;
  return caps.providerLimits?.[id] !== 0;
}

function composeConnectGuides(show, openAll, apiBase) {
  const guides = [];
  if (show("claude")) {
    guides.push({
      id: "claude",
      title: "Claude Code",
      lines: [
        `ANTHROPIC_BASE_URL=${apiBase}`,
        "ANTHROPIC_AUTH_TOKEN=your API key",
      ],
    });
  }
  if (show("claude") || show("codex") || show("cursor")) {
    const prefixes = [];
    if (show("claude")) prefixes.push("cc/ for Claude");
    if (show("codex")) prefixes.push("cx/ for Codex");
    if (show("cursor")) prefixes.push("cu/ for native Cursor");
    guides.push({
      id: "cursor",
      title: "Cursor",
      lines: [
        "Settings, Models, enable OpenAI API key.",
        `Base URL ${apiBase}`,
        `Custom model prefix: ${prefixes.join(", ")}.`,
      ],
    });
  }
  if (show("codex")) {
    guides.push({
      id: "codex",
      title: "Codex",
      lines: [
        `OPENAI_BASE_URL=${apiBase}`,
        "OPENAI_API_KEY=your API key",
      ],
    });
  }
  if (!openAll && (show("opencode") || show("opencode-go"))) {
    const which = [
      show("opencode") ? "oc/ for OpenCode" : "",
      show("opencode-go") ? "opencode-go/ for OpenCode Go" : "",
    ].filter(Boolean).join(", ");
    guides.push({
      id: "opencode",
      title: "OpenCode",
      lines: [`Base URL ${apiBase}`, which],
    });
  }
  if (!openAll && show("antigravity")) {
    guides.push({
      id: "google",
      title: "Google",
      lines: [
        "Use an ag/ model, for example ag/gemini-3-flash.",
        `Base URL ${apiBase}`,
      ],
    });
  }
  if (!openAll && show("openrouter")) {
    guides.push({
      id: "openrouter",
      title: "OpenRouter",
      lines: ["Models use the openrouter/ prefix.", `Base URL ${apiBase}`],
    });
  }
  if (!openAll && show("kilocode")) {
    guides.push({
      id: "kilo",
      title: "Kilo Code",
      lines: [`Base URL ${apiBase}`, "Paste your API key from this page."],
    });
  }
  return guides;
}

export function connectGuides(caps, apiBase) {
  const view = includedProviders(caps);
  if (view.paused) return [];
  return composeConnectGuides(
    (id) => view.openAll || allowPool(caps, id),
    view.openAll,
    apiBase
  );
}

export function connectGuidesForLimits(limits, apiBase) {
  const blockedProviders = (limits?.blocked?.providers || []).map((id) => String(id).toLowerCase());
  const blockedModels = (limits?.blocked?.models || []).map((id) => String(id));
  const allowProviders = (limits?.allowOnly?.providers || []).map((id) => String(id).toLowerCase());
  const allowModels = (limits?.allowOnly?.models || []).map((id) => String(id));
  const hasAllow = allowProviders.length > 0 || allowModels.length > 0;
  const openAll = !hasAllow && blockedProviders.length === 0 && blockedModels.length === 0;
  const show = (id) => {
    if (allowProviders.length > 0) return allowProviders.includes(String(id).toLowerCase());
    return !blockedProviders.includes(String(id).toLowerCase());
  };
  return composeConnectGuides(show, openAll, apiBase);
}
