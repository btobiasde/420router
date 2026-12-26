// Fast mode: the same model with faster inference at a higher price.
//
//   Anthropic  body.speed = "fast". Only some models have it, the others answer
//              with an error. A subscription pays for it from usage credits.
//   Codex      body.service_tier = "priority", called "fast" in the Codex CLI.
//              Every model in the Codex catalog lists it.
//
// Fast requests have their own limits. A refused fast request therefore says
// nothing about the account: it is sent again at standard speed instead of being
// reported as an account failure, and fast mode pauses for that account and
// model. The pause matters because both speeds keep separate prompt caches, so
// switching back and forth would write the whole conversation again each time.

import { HTTP_STATUS } from "../config/runtimeConfig.js";

const FAST = "fast";
const CODEX_FAST_TIERS = new Set(["fast", "priority"]);
const ANTHROPIC_PROVIDERS = new Set(["claude", "anthropic"]);
// https://platform.claude.com/docs/en/build-with-claude/fast-mode#feature-availability
// Opus 5.6 has it on Google Cloud only.
const ANTHROPIC_FAST_MODELS = /^claude-(?:fable-5-2|mythos-5-2|opus-5-5|opus-5)(?:-\d{8})?$/;
const CODEX_FAST_MODELS = /^gpt-(?!image)/;

const HTTP_OVERLOADED = 529;
const REFUSED_STATUS = new Set([HTTP_STATUS.PAYMENT_REQUIRED, HTTP_STATUS.FORBIDDEN, HTTP_STATUS.RATE_LIMITED, HTTP_OVERLOADED]);
// A 400 has many reasons; only these words make it one about the speed.
const REFUSED_TEXT = /fast[ _-]?mode|\bspeed\b|service_tier|usage credits|extra usage/i;
// Anthropic answers 429 as well when the account has no usage credits.
const NEEDS_CREDITS_TEXT = /usage credits|extra usage/i;
const LIMIT_PAUSE_MS = 10 * 60 * 1000;
const NOT_AVAILABLE_PAUSE_MS = 30 * 60 * 1000;

// On globalThis because Next bundles this module more than once.
const pausedUntil = (globalThis.__fastModePauses ??= new Map());

const pauseKey = (connectionId, model) => `${connectionId || ""}|${model}`;
const bareModel = (model) => String(model || "").replace(/\([^)]*\)$/, "").replace(/\[1m\]$/i, "");

export function supportsFastMode(provider, model) {
  if (ANTHROPIC_PROVIDERS.has(provider)) return ANTHROPIC_FAST_MODELS.test(bareModel(model));
  if (provider === "codex") return CODEX_FAST_MODELS.test(bareModel(model));
  return false;
}

export function isFastRequest(body, provider) {
  if (ANTHROPIC_PROVIDERS.has(provider)) return body?.speed === FAST;
  if (provider === "codex") return CODEX_FAST_TIERS.has(body?.service_tier);
  return false;
}

export function dropFastMode(body) {
  delete body.speed;
  delete body.service_tier;
}

/**
 * Put the wanted speed on the final upstream body.
 * `forced`: the combo asks for it. `clientSpeed`: `speed` of an Anthropic client.
 * The service tier of an OpenAI client stays with OpenAI models: on Anthropic it
 * would spend usage credits nobody asked for.
 */
export function applyFastMode(body, provider, { forced = false, clientSpeed = null, connectionId = null } = {}, now = Date.now()) {
  const anthropic = ANTHROPIC_PROVIDERS.has(provider);
  if (!anthropic && provider !== "codex") return false;
  const wanted = forced || clientSpeed === FAST || isFastRequest(body, provider);
  const usable = wanted && supportsFastMode(provider, body.model) && !isFastModePaused(connectionId, body.model, now);
  if (anthropic) {
    if (usable) body.speed = FAST;
    else delete body.speed;
  } else if (usable) {
    body.service_tier = "priority";
  } else if (wanted) {
    delete body.service_tier;
  }
  return usable;
}

export function isFastModePaused(connectionId, model, now = Date.now()) {
  const key = pauseKey(connectionId, bareModel(model));
  const until = pausedUntil.get(key);
  if (!until) return false;
  if (until > now) return true;
  pausedUntil.delete(key);
  return false;
}

/** True when the provider may have refused the speed and not the request itself. */
export async function isFastModeRefusal(response) {
  if (REFUSED_STATUS.has(response.status)) return true;
  if (response.status !== HTTP_STATUS.BAD_REQUEST) return false;
  return REFUSED_TEXT.test(await response.clone().text().catch(() => ""));
}

/** Call once the same request went through at standard speed. Returns the pause in ms. */
export function pauseFastMode(connectionId, model, refusal, message = "", now = Date.now()) {
  const limited = (refusal.status === HTTP_STATUS.RATE_LIMITED || refusal.status === HTTP_OVERLOADED) && !NEEDS_CREDITS_TEXT.test(message);
  const retryAfterMs = Number(refusal.headers?.get?.("retry-after")) * 1000 || 0;
  const pauseMs = limited ? Math.max(LIMIT_PAUSE_MS, retryAfterMs) : NOT_AVAILABLE_PAUSE_MS;
  pausedUntil.set(pauseKey(connectionId, bareModel(model)), now + pauseMs);
  return pauseMs;
}

export function resetFastModePauses() {
  pausedUntil.clear();
}

/** The provider's own word on the speed counts, otherwise what was asked for. */
export function ranFast(usage, requestedSpeed) {
  return (usage?.speed || requestedSpeed) === FAST;
}
