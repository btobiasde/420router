// Unified thinking normalization: extract client intent → apply provider-native format.
// Config-driven: thinking format/limits come from capabilities.js + registry transport,
// never hardcoded per-model here. See .docs/thinking/plan.md MATRIX VI-A.

import { getCapabilitiesForModel } from "../../providers/capabilities.js";
import { getThinkingLevels } from "../../providers/thinkingLevels.js";
import { effortProvider, gatewayLevels, mapGatewayEffort } from "../../config/gatewayEffort.js";
import { isDeepSeekModel } from "../../providers/models/helpers.js";
import { FORMATS } from "../formats.js";
import { PROVIDERS } from "../../providers/index.js";
import { LEVEL_TO_BUDGET, budgetToLevel, effortToBudget, effortToThinkingLevel } from "./thinking.js";

// Map a target wire-format to its native thinking format (when capability has none).
const FORMAT_TO_NATIVE = {
  openai: "openai",
  "openai-responses": "openai",
  "openai-response": "openai",
  codex: "openai",
  claude: "claude-budget",
  gemini: "gemini-budget",
  "gemini-cli": "gemini-budget",
  vertex: "gemini-budget",
  antigravity: "gemini-budget",
  kiro: "kiro",
  commandcode: "commandcode",
};

// Strip a trailing thinking suffix "model(value)" → "model" (no-op when absent).
export function stripThinkingSuffix(model) {
  if (typeof model !== "string") return model;
  const m = model.match(/^(.*)\([^()]+\)\s*$/);
  return m ? m[1].trim() : model;
}

// Parse model-name suffix "model(value)" → { cleanModel, override }.
// value: level name (high) | number (8192) | auto | none. null override when absent.
export function parseSuffix(model) {
  if (typeof model !== "string") return { cleanModel: model, override: null };
  const m = model.match(/^(.*)\(([^()]+)\)\s*$/);
  if (!m) return { cleanModel: model, override: null };
  const cleanModel = m[1].trim();
  const raw = m[2].trim().toLowerCase();
  if (raw === "none" || raw === "off") return { cleanModel, override: { mode: "none" } };
  if (raw === "auto") return { cleanModel, override: { mode: "auto" } };
  if (raw === "ultra") return { cleanModel, override: { mode: "level", level: raw } };
  if (/^\d+$/.test(raw)) return { cleanModel, override: { mode: "budget", budget: Number(raw) } };
  if (LEVEL_TO_BUDGET[raw] !== undefined) return { cleanModel, override: { mode: "level", level: raw } };
  return { cleanModel, override: null };
}

// Extract unified thinking intent from a request body (post-translation, mixed shapes).
// Returns { mode, budget?, level? } or null when no thinking intent present.
export function extractThinking(body) {
  if (!body || typeof body !== "object") return null;

  // Clients often keep the last selected level in the body when the switch is off.
  if (body.thinking?.type === "disabled" || body.enable_thinking === false || body.reasoning?.enabled === false) {
    return { mode: "none" };
  }

  // Claude output_config.effort (explicit) takes priority over adaptive thinking.
  const oc = body.output_config?.effort;
  if (typeof oc === "string" && oc) {
    const e = oc.toLowerCase();
    if (e === "none" || e === "off") return { mode: "none" };
    if (e === "auto") return { mode: "auto" };
    return { mode: "level", level: e };
  }

  // OpenAI chat / Responses shape — check effort first (zai sends both thinking object and reasoning.effort)
  const effort = body.reasoning_effort ?? (typeof body.reasoning === "object" ? body.reasoning?.effort : null);
  if (typeof effort === "string" && effort) {
    const e = effort.toLowerCase();
    if (e === "none" || e === "off") return { mode: "none" };
    if (e === "auto") return { mode: "auto" };
    return { mode: "level", level: e };
  }

  // Claude shape
  const t = body.thinking;
  if (t && typeof t === "object") {
    if (t.type === "adaptive" || t.type === "enabled") {
      const budget = Number(t.budget_tokens);
      if (Number.isFinite(budget) && budget > 0) return { mode: "budget", budget };
      return { mode: "auto" };
    }
  }

  // Gemini shape (top-level, generationConfig, or request envelope)
  const tc = body.thinkingConfig || body.generationConfig?.thinkingConfig || body.request?.generationConfig?.thinkingConfig;
  if (tc && typeof tc === "object") {
    if (typeof tc.thinkingLevel === "string") return { mode: "level", level: tc.thinkingLevel.toLowerCase() };
    const tb = Number(tc.thinkingBudget);
    if (Number.isFinite(tb)) {
      if (tb === 0) return { mode: "none" };
      if (tb < 0) return { mode: "auto" };
      return { mode: "budget", budget: tb };
    }
  }

  // Qwen shape
  if (body.enable_thinking === true) {
    const tb = Number(body.thinking_budget);
    if (Number.isFinite(tb) && tb > 0) return { mode: "budget", budget: tb };
    return { mode: "auto" };
  }

  return null;
}

// Dashboard / CLI override: "on" | "off" | "none" | "low" | "medium" | "high" | …
// null means Auto — leave the client request untouched.
export function thinkingConfigFromProviderMode(mode) {
  const m = String(mode || "").trim();
  if (!m || m.toLowerCase() === "auto") return null;
  const lower = m.toLowerCase();
  if (lower === "on") return { mode: "budget", budget: 10000 };
  if (lower === "off" || lower === "none") return { mode: "none" };
  if (/^\d+$/.test(m)) return { mode: "budget", budget: Number(m) };
  return { mode: "level", level: lower };
}

// Strip client thinking fields and write a unified intent so captureThinking
// / applyThinking see 9Router's choice, not Cursor's leftover effort=medium.
export function injectThinkingIntent(body, cfg) {
  if (!body || typeof body !== "object" || !cfg || cfg.mode === "auto") return body;
  // Responses clients send the summary display preference inside `reasoning`; it is
  // not part of the thinking intent, so keep it when re-writing the effort.
  const summary = typeof body.reasoning?.summary === "string" ? body.reasoning.summary : null;
  const next = { ...body };
  if (next.generationConfig && typeof next.generationConfig === "object") {
    next.generationConfig = { ...next.generationConfig };
  }
  if (next.request?.generationConfig && typeof next.request.generationConfig === "object") {
    next.request = { ...next.request, generationConfig: { ...next.request.generationConfig } };
  }
  if (next.params && typeof next.params === "object") next.params = { ...next.params };
  // Claude-shaped bodies carry the effort in output_config; a bare reasoning_effort
  // would make captureThinking treat them as an OpenAI client asking for summaries.
  const openAIShaped = body.reasoning_effort !== undefined || (body.reasoning && typeof body.reasoning === "object");
  const claudeShaped = !openAIShaped
    && ((body.thinking && typeof body.thinking === "object") || (body.output_config && typeof body.output_config === "object"));
  const claudeDisplay = typeof body.thinking?.display === "string" ? body.thinking.display : undefined;
  stripAll(next);
  if (claudeShaped && body.output_config?.format) next.output_config = { format: body.output_config.format };
  if (cfg.mode === "none") {
    next.thinking = { type: "disabled" };
    next.reasoning_effort = "none";
  } else if (cfg.mode === "budget") {
    next.thinking = { type: "enabled", budget_tokens: Number.isFinite(cfg.budget) ? cfg.budget : 10000, ...(claudeDisplay ? { display: claudeDisplay } : {}) };
  } else if (cfg.mode === "level" && cfg.level) {
    if (claudeShaped) {
      next.output_config = { ...(body.output_config || {}), effort: cfg.level };
      if (claudeDisplay) next.thinking = { type: "adaptive", display: claudeDisplay };
    } else {
      next.reasoning_effort = cfg.level;
      if (summary) next.reasoning = { effort: cfg.level, summary };
    }
  }
  return next;
}

// Capture thinking intent from a body before format translation strips it.
// Besides the effort, records whether an OpenAI-shaped client wants the thinking
// text itself: Claude returns it only with thinking.display "summarized", a field
// OpenAI has no equivalent for, so the intent cannot survive translation on its own.
export function captureThinking(body) {
  const cfg = extractThinking(body);
  if (!cfg || cfg.mode === "none") return cfg;
  const display = openAIThinkingDisplay(body);
  return display ? { ...cfg, display } : cfg;
}

function openAIThinkingDisplay(body) {
  // Responses API: reasoning.summary is the explicit request for reasoning text.
  if (body.reasoning && typeof body.reasoning === "object") {
    const summary = body.reasoning.summary;
    return typeof summary === "string" && summary && summary !== "none" ? "summarized" : undefined;
  }
  // Chat Completions has no summary knob. A client setting reasoning_effort is
  // asking for reasoning, and reasoning_content is how it would receive it.
  if (typeof body.reasoning_effort === "string") return "summarized";
  return undefined;
}

const NATIVE_ONLY_FORMATS = new Set(["gemini-level", "gemini-budget", "claude-budget", "claude-adaptive", "kiro"]);

// Self-hosted gateways (vLLM/SGLang) validate thinking.budget_tokens; first-party
// DeepSeek ignores it. Only dynamic compat nodes opt into the passthrough.
const isOpenAICompatibleNode = (provider) => String(provider || "").startsWith("openai-compatible-");

function resolveFormat(targetFormat, model, provider) {
  if (targetFormat === "commandcode") return "commandcode";
  // A multi-endpoint provider can declare, per transports[] entry, the thinking shape that
  // endpoint accepts. It wins over the model's thinkingFormat, which describes the Chat wire:
  // strict /responses upstreams (Meta, OpenCode Go) reject Chat-shaped reasoning_effort /
  // thinking:{type} and need reasoning:{effort,summary} instead.
  const transportFmt = provider
    ? PROVIDERS[provider]?.transports?.find((t) => t.format === targetFormat)?.thinkingFormat
    : null;
  if (transportFmt) return transportFmt;
  const providerFmt = provider ? PROVIDERS[provider]?.thinkingFormat : null;
  if (providerFmt) return providerFmt;
  const caps = getCapabilitiesForModel(provider, model);
  const isOpenAIWire = targetFormat === "openai" || targetFormat === "openai-responses";
  if (caps.thinkingFormat && !(isOpenAIWire && NATIVE_ONLY_FORMATS.has(caps.thinkingFormat))) {
    return caps.thinkingFormat;
  }
  return FORMAT_TO_NATIVE[targetFormat] || "openai";
}

// Convert unified config to a budget number (for budget-based formats).
function toBudget(cfg, range) {
  let budget;
  if (cfg.mode === "budget") budget = cfg.budget;
  else if (cfg.mode === "level") budget = effortToBudget(cfg.level);
  else if (cfg.mode === "auto") return -1;
  if (!Number.isFinite(budget)) return undefined;
  if (range) {
    if (range.min != null && budget < range.min) budget = range.min;
    if (range.max != null && budget > range.max) budget = range.max;
  }
  return budget;
}

// Convert unified config to a discrete level string.
function toLevel(cfg) {
  if (cfg.mode === "level") return cfg.level;
  if (cfg.mode === "budget") return budgetToLevel(cfg.budget) || "medium";
  if (cfg.mode === "auto") return "auto";
  return null;
}

function normalizeOpenAILevel(level, supportedLevels) {
  if (level !== "max" && level !== "ultra") return level;
  if (supportedLevels?.includes(level)) return level;
  if (level === "ultra" && supportedLevels?.includes("max")) return "max";
  return "xhigh";
}

function toGeminiThinkingLevel(cfg) {
  const raw = cfg.mode === "auto" ? "high" : (toLevel(cfg) || "high");
  return effortToThinkingLevel(raw);
}

function toKimiReasoningEffort(cfg) {
  const level = toLevel(cfg);
  if (level === "auto") return "high";
  if (level === "minimal") return "low";
  if (level === "xhigh") return "max";
  if (["low", "medium", "high", "max"].includes(level)) return level;
  return null;
}

const GEMINI_LEVEL_OUTPUT_FLOOR = {
  minimal: 4096,
  low: 8192,
  medium: 16384,
  high: 65535,
};

function geminiBudgetOutputFloor(budget) {
  if (budget === -1) return 32768;
  if (!Number.isFinite(budget)) return 32768;
  if (budget <= 1024) return 8192;
  if (budget <= 8192) return 16384;
  if (budget <= 24576) return 32768;
  return 65535;
}

function geminiLevelOutputFloor(level) {
  return GEMINI_LEVEL_OUTPUT_FLOOR[level] || GEMINI_LEVEL_OUTPUT_FLOOR.high;
}

// Gemini nests thinkingConfig under generationConfig. gemini-cli / antigravity wrap
// the whole request in a { request: { generationConfig } } envelope — target the
// envelope's generationConfig when present, else the top-level one.
function getGeminiGenerationConfig(body) {
  if (body.request && typeof body.request === "object") {
    if (!body.request.generationConfig || typeof body.request.generationConfig !== "object") {
      body.request.generationConfig = {};
    }
    return body.request.generationConfig;
  }
  if (!body.generationConfig || typeof body.generationConfig !== "object") {
    body.generationConfig = {};
  }
  return body.generationConfig;
}

function setGeminiThinking(body, tc) {
  const gc = getGeminiGenerationConfig(body);
  gc.thinkingConfig = tc;
}

function ensureGeminiOutputFloor(body, floor, caps) {
  const cap = Number.isFinite(caps?.maxOutput) ? caps.maxOutput : floor;
  const target = Math.min(floor, cap);
  const gc = getGeminiGenerationConfig(body);
  const current = Number(gc.maxOutputTokens);
  if (!Number.isFinite(current) || current < target) {
    gc.maxOutputTokens = target;
  }
}

// Strip every known thinking field from a body (used before re-applying / when unsupported).
function stripAll(body) {
  delete body.thinking;
  delete body.reasoning_effort;
  delete body.reasoning;
  delete body.thinkingConfig;
  delete body.enable_thinking;
  delete body.thinking_budget;
  delete body.output_config;
  if (body.generationConfig) delete body.generationConfig.thinkingConfig;
  if (body.request?.generationConfig) delete body.request.generationConfig.thinkingConfig;
  if (body.params && typeof body.params === "object") {
    delete body.params.reasoning_effort;
    delete body.params.thinking;
  }
}

// Apply unified thinking config to body in the resolved provider-native format.
function applyFormat(fmt, body, cfg, caps, supportedLevels, display, model = "", budgetPassthrough = false) {
  const none = cfg.mode === "none";
  const canDisable = caps.thinkingCanDisable !== false;
  // Model cannot disable thinking → clamp "none" to minimal effort instead.
  const eff = none && !canDisable ? { mode: "level", level: "minimal" } : cfg;

  switch (fmt) {
    case "openai": {
      if (none && canDisable) { body.reasoning_effort = "none"; break; }
      const level = toLevel(eff);
      if (level) body.reasoning_effort = normalizeOpenAILevel(level, supportedLevels);
      break;
    }
    case "openai-responses": {
      // The Responses API nests effort: reasoning:{effort,summary}. A top-level
      // reasoning_effort is rejected by strict upstreams (Meta: "unknown
      // parameter `reasoning_effort`"). "none" is expressed by omitting reasoning.
      if (none && canDisable) { delete body.reasoning; break; }
      const level = toLevel(eff);
      if (level) {
        const current = body.reasoning && typeof body.reasoning === "object" && !Array.isArray(body.reasoning)
          ? body.reasoning
          : {};
        body.reasoning = { ...current, effort: normalizeOpenAILevel(level, supportedLevels) };
        if (!body.reasoning.summary) body.reasoning.summary = "auto";
      }
      delete body.reasoning_effort;
      break;
    }
    case "claude-adaptive": {
      if (none && canDisable) { body.thinking = { type: "disabled" }; break; }
      const level = toLevel(eff);
      // Models that can disable thinking need the explicit adaptive switch.
      // Permanently adaptive models such as Fable 5.1 accept effort directly. Claude
      // ones still get the switch when it carries a requested display: display
      // defaults to "omitted" there, so dropping it hides the thinking text. A
      // thinking-off request (clamped to minimal) asks for no thinking text.
      if (canDisable) body.thinking = { type: "adaptive", ...(display ? { display } : {}) };
      else if (display && level !== "minimal" && /claude/i.test(model)) body.thinking = { type: "adaptive", display };
      else delete body.thinking;
      // xhigh is model-gated (Opus/Sonnet 4.6 reject it) — clamp when not advertised.
      // Claude effort has no "minimal" (always-on models clamp "none" to it).
      body.output_config = { effort: level === "auto" ? "high"
        : level === "minimal" ? "low"
        : level === "xhigh" && !supportedLevels?.includes("xhigh") ? "high" : level };
      break;
    }
    case "claude-budget": {
      if (none && canDisable) { body.thinking = { type: "disabled" }; break; }
      const budget = toBudget(eff, caps.thinkingRange);
      body.thinking = budget === -1 ? { type: "enabled", ...(display ? { display } : {}) } : { type: "enabled", budget_tokens: budget || 8192, ...(display ? { display } : {}) };
      break;
    }
    case "gemini-level": {
      let level = none ? "minimal" : toGeminiThinkingLevel(eff);
      // Models without a "minimal" tier (Gemini 4) reject it with 400 — clamp to the lowest supported level.
      const lowest = supportedLevels?.find((l) => l !== "none");
      if (supportedLevels?.length && lowest && !supportedLevels.includes(level)) level = lowest;
      setGeminiThinking(body, { thinkingLevel: level, includeThoughts: level !== "minimal" });
      ensureGeminiOutputFloor(body, geminiLevelOutputFloor(level), caps);
      break;
    }
    case "gemini-budget": {
      if (none && canDisable) { setGeminiThinking(body, { thinkingBudget: 0, includeThoughts: false }); break; }
      const budget = toBudget(eff, caps.thinkingRange);
      setGeminiThinking(body, { thinkingBudget: budget ?? -1, includeThoughts: true });
      ensureGeminiOutputFloor(body, geminiBudgetOutputFloor(budget ?? -1), caps);
      break;
    }
    case "zai": {
      // Z.ai ignores thinking.disabled → must use enable_thinking:false to turn off.
      if (none && canDisable) { body.enable_thinking = false; delete body.thinking; break; }
      body.thinking = { type: "enabled" };
      // reasoning_effort is only read by z.ai from GLM-5.2 onward — older GLM ignores it
      // (see thinkingEffortSupported in capabilities.js). Skip on unsupported models so we
      // don't send a field the API doesn't recognize.
      if (caps.thinkingEffortSupported) {
        const zaiLvl = toLevel(eff);
        // GLM-5.3 only accepts exactly low|high|max (anything else errors); GLM-5.2 accepts
        // a wider set but z.ai maps low/medium->high and xhigh->max server-side anyway, so
        // this 3-value mapping matches both.
        body.reasoning_effort = (zaiLvl === "low" || zaiLvl === "minimal") ? "low"
          : (zaiLvl === "high" || zaiLvl === "medium") ? "high"
          : "max";
      }
      break;
    }
    case "qwen": {
      if (none && canDisable) { body.enable_thinking = false; break; }
      body.enable_thinking = true;
      const budget = toBudget(eff, caps.thinkingRange);
      if (Number.isFinite(budget) && budget > 0) body.thinking_budget = budget;
      break;
    }
    case "deepseek": {
      if (none && canDisable) { body.thinking = { type: "disabled" }; break; }
      // Keep an explicit budget captured before translation/stripAll; strict
      // DeepSeek-compatible hosts validate it when thinking is enabled.
      body.thinking = budgetPassthrough && cfg.mode === "budget" && Number.isFinite(cfg.budget) && cfg.budget > 0
        ? { type: "enabled", budget_tokens: cfg.budget }
        : { type: "enabled" };
      // Other hosts using the DeepSeek wire format may lack low or reject max.
      const level = toLevel(eff);
      const want = level === "xhigh" || level === "max" ? "max"
        : (level === "low" || level === "minimal") && supportedLevels?.includes("low") ? "low"
        : "high";
      body.reasoning_effort = want === "max" && supportedLevels && !supportedLevels.includes("max") ? "high" : want;
      break;
    }
    case "kimi": {
      if (none && canDisable) { body.thinking = { type: "disabled" }; break; }
      const effort = toKimiReasoningEffort(eff);
      if (effort) body.reasoning_effort = effort;
      break;
    }
    case "minimax": {
      // M3 adaptive; M2.x cannot disable (handled via canDisable clamp).
      body.thinking = { type: none && canDisable ? "disabled" : "adaptive" };
      break;
    }
    case "hunyuan": {
      if (none && canDisable) { body.thinking = { type: "disabled" }; break; }
      const budget = toBudget(eff, caps.thinkingRange);
      body.thinking = budget === -1 ? { type: "enabled" } : { type: "enabled", budget_tokens: budget || 8192 };
      break;
    }
    case "step": {
      if (none && canDisable) break;
      const level = toLevel(eff);
      if (level) body.reasoning_effort = level === "xhigh" || level === "max" ? "high" : level;
      break;
    }
    case "nous": {
      // Nous's first-party client omits `reasoning` when disabled and sends a
      // nested object when enabled. The API does not advertise top-level
      // `reasoning_effort` for all models, so send nested `reasoning`.
      if (none && canDisable) break;
      const level = eff.mode === "auto" ? "medium" : toLevel(eff);
      body.reasoning = {
        enabled: true,
        ...(level ? { effort: level } : {}),
      };
      break;
    }
    case "tokenrouter": {
      // TokenRouter's reasoning_effort enum is low/medium/high/xhigh/max — it rejects
      // "none"/"auto" with a 400 and supports "max" natively (no clamp like openai).
      // "none" → omit the field so the upstream default applies; pass levels through.
      if (none || eff.mode === "auto") break;
      const level = toLevel(eff);
      if (level) body.reasoning_effort = level;
      break;
    }
    case "kiro":
      // Kiro thinking handled via system-tag injection in openai-to-kiro.js; no body field here.
      break;
    case "commandcode": {
      // Native CLI sends reasoning_effort inside params of the /alpha/generate envelope.
      if (!body.params || typeof body.params !== "object") body.params = {};
      if (none && canDisable) {
        delete body.params.reasoning_effort;
        break;
      }
      const rawLevel = toLevel(eff);
      const level = rawLevel === "auto" ? "high"
        : rawLevel === "minimal" ? "low"
        : rawLevel;
      const validLevels = ["off", "low", "medium", "high", "xhigh", "max"];
      if (level && validLevels.includes(level)) {
        body.params.reasoning_effort = level;
      }
      break;
    }
    default:
      break;
  }
}

// A custom gateway can support more effort levels than the vendor API. Preserve
// explicit choices without applying the vendor's reduced set of levels.
function applyCompatibleEffort(body, targetFormat, model, cfg, caps, supportedLevels) {
  const raw = cfg.mode === "none" ? "none" : toLevel(cfg);
  const level = caps.thinkingFormat === "openai" ? normalizeOpenAILevel(raw, supportedLevels) : raw;
  const summary = body.reasoning?.summary;
  const hasFlag = typeof body.enable_thinking === "boolean";
  stripAll(body);
  if (targetFormat === FORMATS.OPENAI_RESPONSES) {
    if (level && level !== "auto") body.reasoning = { effort: level };
    if (typeof summary === "string" && level !== "none") body.reasoning = { ...body.reasoning, summary };
  } else if (hasFlag || caps.thinkingFormat === "qwen" || caps.thinkingFormat === "zai") {
    body.enable_thinking = level !== "none";
    if (level !== "none") body.reasoning_effort = level;
  } else if (isDeepSeekModel(model)) {
    body.thinking = { type: level === "none" ? "disabled" : "enabled" };
    if (level !== "none") body.reasoning_effort = level;
  } else {
    body.reasoning_effort = level;
  }
  return body;
}

// Public entry: normalize thinking for the resolved target format.
// `intent` is a pre-captured config (from captureThinking on the original body);
// falls back to extracting from the current body when omitted.
export function applyThinking(targetFormat, model, body, provider = null, intent = undefined, baseUrl = null) {
  if (!body || typeof body !== "object") return body;

  const { cleanModel, override } = parseSuffix(model);
  let cfg = override || intent || extractThinking(body);
  const caps = getCapabilitiesForModel(provider, cleanModel);
  const upstream = effortProvider(provider, baseUrl);
  const levels = gatewayLevels(upstream, cleanModel);
  const gateway = upstream === "openrouter" || upstream === "openscale";
  const customOpenAI = isOpenAICompatibleNode(provider);
  const customClaude = typeof provider === "string" && provider.startsWith("anthropic-compatible-");
  const outputConfig = targetFormat === FORMATS.CLAUDE ? body.output_config : null;
  // OpenRouter accepts model IDs outside the local catalog. Unknown is not a veto.
  if (!caps.reasoning && !levels && !gateway && !customOpenAI && !customClaude) {
    stripAll(body);
    return body;
  }
  if (!cfg) return body;

  const supportedLevels = levels || getThinkingLevels(provider, cleanModel);
  const raw = cfg.mode === "none" ? "none" : toLevel(cfg);
  if (gateway && targetFormat === FORMATS.OPENAI) {
    const exclude = body.reasoning?.exclude;
    const level = !levels && caps.thinkingFormat === "openai" && upstream === "openrouter"
      ? normalizeOpenAILevel(raw, supportedLevels) : mapGatewayEffort(raw, levels);
    stripAll(body);
    if (level === "auto") body.reasoning = { enabled: true };
    else if (level) body.reasoning_effort = level;
    if (typeof exclude === "boolean") body.reasoning = { ...body.reasoning, exclude };
    return body;
  }
  if (levels && raw !== "auto") {
    const level = mapGatewayEffort(raw, levels);
    if (level && level !== "none") cfg = { mode: "level", level };
  }
  if (customOpenAI && (targetFormat === FORMATS.OPENAI_RESPONSES || (!levels && (cfg.mode === "level" || cfg.mode === "none")))) {
    return applyCompatibleEffort(body, targetFormat, cleanModel, cfg, caps, supportedLevels);
  }
  const nativeDeepSeek = upstream === "deepseek" && targetFormat === FORMATS.CLAUDE;
  const fmt = nativeDeepSeek ? "claude-adaptive"
    : customClaude && !caps.thinkingFormat?.startsWith("claude-")
      ? (cfg.mode === "budget" ? "claude-budget" : "claude-adaptive")
      : resolveFormat(targetFormat, cleanModel, provider);
  // Anthropic's `display` (summarized | omitted) decides whether thinking text
  // comes back at all; keep what the client asked for instead of resetting it.
  // An OpenAI-shaped client's ask arrives via the captured intent instead.
  const display = typeof body.thinking?.display === "string" ? body.thinking.display : intent?.display;
  stripAll(body);
  applyFormat(fmt, body, cfg, caps, supportedLevels, display, cleanModel, customOpenAI);
  if (outputConfig?.format) body.output_config = { format: outputConfig.format, ...body.output_config };
  return body;
}
