// Release metadata from models.dev for the Models page, kept next to the
// capability catalog. Missing file means: no names, dates or families.

import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/lib/dataDir.js";

export const RELEASES_FILE = path.join(DATA_DIR, "model-releases.json");
export const RELEASES_VERSION = 1;
const MAX_AGE_MONTHS = 18;

// First-party upstream ids. Order matters: the first one that lists a model
// names it, and resellers (tencent, alibaba) come after the original makers.
export const MAKERS = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  deepseek: "DeepSeek",
  moonshotai: "Moonshot",
  zai: "Z.ai",
  zhipuai: "Z.ai",
  minimax: "MiniMax",
  xiaomi: "Xiaomi",
  stepfun: "StepFun",
  mistral: "Mistral",
  meta: "Meta",
  cohere: "Cohere",
  tencent: "Tencent",
  alibaba: "Alibaba",
};

// Several makers also resell others; only their own brand makes them the maker.
const OWN_MODELS = {
  anthropic: /^claude/,
  openai: /^(gpt|o\d|codex|chatgpt)/,
  google: /^(gemini|gemma)/,
  xai: /^grok/,
  deepseek: /^deepseek/,
  moonshotai: /^(kimi|moonshot)/,
  zai: /^glm/,
  zhipuai: /^glm/,
  minimax: /^minimax/,
  xiaomi: /^mimo/,
  stepfun: /^step/,
  mistral: /^(mistral|ministral|magistral|codestral|devstral|pixtral|voxtral|leanstral)/,
  meta: /^(llama|muse)/,
  cohere: /^(command|c4ai|north|aya)/,
  tencent: /^(hy|hunyuan)/,
  alibaba: /^(qwen|qwq)/,
};

// Only for this page; the capability sync must keep codex on its own tables.
const EXTRA_ALIASES = { codex: "openai" };

// Same real model under different spellings: vendor prefix, ":free", release
// date, "5.6" against "5-6". Every other suffix (-fast, -mini, [1m]) stays.
export function modelKey(modelId) {
  return String(modelId || "")
    .trim()
    .toLowerCase()
    .split("/").pop()
    .replace(/^(?:(?:us|eu|ap|global)\.)?(?:anthropic|openai|meta|mistral|xai|deepseek|amazon)\./, "")
    .replace(/:free$/, "")
    .replace(/-v\d+:\d+$/, "")
    .replace(/[-@](?:20\d{6}|20\d\d-\d\d-\d\d)$/, "")
    .replace(/(\d)\.(?=\d)/g, "$1-");
}

const SPECIALISED = /(^|[-_.:[])(healthcare|cyber|image|tts|stt|embed|embedding|batch|free|highspeed|ultraspeed|audio|transcribe|realtime|live|review|guard|moderation|translate|fast|1m)($|[-_.:\]])/i;

export function isSpecialised(modelId) {
  return SPECIALISED.test(String(modelId || ""));
}

function fullDate(value) {
  const text = String(value || "");
  if (/^\d{4}-\d\d-\d\d/.test(text)) return text.slice(0, 10);
  return /^\d{4}-\d\d$/.test(text) ? `${text}-01` : null;
}

export function buildReleases(catalog, localProviderIds, aliases, now = Date.now()) {
  const cutoffDate = new Date(now);
  cutoffDate.setUTCMonth(cutoffDate.getUTCMonth() - MAX_AGE_MONTHS);
  const cutoff = cutoffDate.toISOString().slice(0, 10);

  const known = localProviderIds.map((id) => EXTRA_ALIASES[id] || (catalog[id] ? id : aliases[id] || id));
  const upstreamIds = [...new Set([...Object.keys(MAKERS), ...known])];

  const models = {};
  const claimed = new Set();
  for (const upstreamId of upstreamIds) {
    for (const [modelId, model] of Object.entries(catalog[upstreamId]?.models || {})) {
      if (!(model?.modalities?.output || []).includes("text")) continue;
      const key = modelKey(modelId);
      if (!key || claimed.has(key)) continue;
      // An old model stays old even when a gateway lists it with a newer date.
      if (MAKERS[upstreamId]) claimed.add(key);
      const date = fullDate(model.release_date);
      if (!date || date < cutoff || models[key]) continue;
      models[key] = {
        id: modelId,
        name: model.name || modelId,
        family: model.family || undefined,
        date,
        context: model.limit?.context || undefined,
        output: model.limit?.output || undefined,
        vision: (model.modalities?.input || []).includes("image") || undefined,
        reasoning: model.reasoning || undefined,
        maker: OWN_MODELS[upstreamId]?.test(key) ? MAKERS[upstreamId] : undefined,
      };
    }
  }
  return { v: RELEASES_VERSION, syncedAt: now, models };
}

let cache = { mtime: -1, data: null };

export function readReleases() {
  try {
    const mtime = fs.statSync(RELEASES_FILE).mtimeMs;
    if (mtime !== cache.mtime) {
      const parsed = JSON.parse(fs.readFileSync(RELEASES_FILE, "utf8"));
      cache = { mtime, data: parsed?.v === RELEASES_VERSION ? parsed : null };
    }
    return cache.data;
  } catch {
    cache = { mtime: -1, data: null };
    return null;
  }
}
