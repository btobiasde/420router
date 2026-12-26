// OpenAI-compatible error types mapping (client-facing)
export const ERROR_TYPES = {
  400: { type: "invalid_request_error", code: "bad_request" },
  401: { type: "authentication_error", code: "invalid_api_key" },
  402: { type: "billing_error", code: "payment_required" },
  403: { type: "permission_error", code: "insufficient_quota" },
  404: { type: "invalid_request_error", code: "model_not_found" },
  406: { type: "invalid_request_error", code: "model_not_supported" },
  429: { type: "rate_limit_error", code: "rate_limit_exceeded" },
  500: { type: "server_error", code: "internal_server_error" },
  502: { type: "server_error", code: "bad_gateway" },
  503: { type: "server_error", code: "service_unavailable" },
  504: { type: "server_error", code: "gateway_timeout" }
};

// Default error messages per status code (client-facing)
export const DEFAULT_ERROR_MESSAGES = {
  400: "Bad request",
  401: "Invalid API key provided",
  402: "Payment required",
  403: "You exceeded your current quota",
  404: "Model not found",
  406: "Model not supported",
  429: "Rate limit exceeded",
  500: "Internal server error",
  502: "Bad gateway - upstream provider error",
  503: "Service temporarily unavailable",
  504: "Gateway timeout"
};

// Exponential backoff config for rate limits
export const BACKOFF_CONFIG = {
  base: 2000,
  max: 5 * 60 * 1000,
  maxLevel: 15
};

// Default cooldown for transient/unknown errors
export const TRANSIENT_COOLDOWN_MS = 30 * 1000;

// Recheck distant resets periodically, but respect a precise Codex session deadline.
export const MAX_RATE_LIMIT_COOLDOWN_MS = 30 * 60 * 1000;
export const CODEX_SESSION_WINDOW_MS = 5 * 60 * 60 * 1000;

// ChatGPT (non-Codex) accounts reject models like gpt-5.6-sol with a 400 that
// never recovers until the plan changes. 30s was causing hundreds of retries/day.
export const CAPABILITY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

// Brief lock so the next account/combo model is tried instead of hammering the
// same overloaded upstream. Long enough to skip this account on the next turn.
export const OVERLOADED_COOLDOWN_MS = 20 * 1000;

// Substrings that mean "this account/plan cannot run this model".
export const CAPABILITY_ERROR_TEXTS = [
  "not supported when using",
  "model is not supported",
  "model_not_supported",
];

// Cooldown durations (ms)
const COOLDOWN = {
  long: 2 * 60 * 1000,
  short: 5 * 1000,
  capability: CAPABILITY_COOLDOWN_MS,
  overloaded: OVERLOADED_COOLDOWN_MS,
};

/**
 * Unified error classification rules.
 * Checked top-to-bottom: text rules first (by order), then status rules.
 * Each rule: { text?, status?, cooldownMs?, backoff? }
 *   - text: substring match (case-insensitive) on error message
 *   - status: HTTP status code match
 *   - cooldownMs: fixed cooldown duration
 *   - backoff: true = use exponential backoff (rate limit)
 */
export const ERROR_RULES = [
  // --- Text-based rules (checked first, order = priority) ---
  { provider: "codex", text: "model is not supported when using codex with a chatgpt account", cooldownMs: MAX_RATE_LIMIT_COOLDOWN_MS },
  // Intl gateway blocks affect the account/IP, so let the connection back off.
  { provider: "codebuddy-intl", text: "request illegal", backoff: true },
  { provider: "codebuddy-intl", text: "conversation id missing", backoff: true },
  // NVIDIA NIM returns 400 with "degraded" when specific model cluster is unhealthy.
  // Lock only the degraded model (modelScoped: true) without locking the API key.
  { provider: "nvidia", text: "degraded", cooldownMs: 15 * 60 * 1000, modelScoped: true },
  { text: "no credentials",           cooldownMs: COOLDOWN.long },
  { text: "request not allowed",      cooldownMs: COOLDOWN.short },
  { text: "improperly formed request", cooldownMs: COOLDOWN.long },
  { text: "not supported when using", cooldownMs: COOLDOWN.capability },
  { text: "model is not supported",   cooldownMs: COOLDOWN.capability },
  { text: "model_not_supported",      cooldownMs: COOLDOWN.capability },
  { text: "rate limit",               backoff: true },
  { text: "too many requests",        backoff: true },
  // Groq reports a per-minute token quota (TPM) as HTTP 413 with its own
  // `rate_limit_exceeded` code in the body (#5981). Without these rules the 413
  // fell through to the request-scoped branch: no model lock, no backoff, so the
  // fallback strategy retried the same groq member first on every new request
  // for the whole quota window. The provider's own classification is authoritative.
  { text: "rate_limit_exceeded",      backoff: true },
  { text: "tokens per minute",        backoff: true },
  { text: "requests per minute",      backoff: true },
  // Canonical Gemini/OpenAI quota wording (#5982) - "quota exceeded" never
  // matches "You exceeded your current quota", so a quota error surfacing
  // through the all-accounts-locked 503 envelope only got the generic
  // transient cooldown instead of rate-limit backoff.
  { text: "exceeded your current quota", backoff: true },
  { text: "quota exceeded",           backoff: true },
  { text: "insufficient credit",      backoff: true },
  { text: "credit balance is too low", backoff: true },
  { text: "capacity",                 backoff: true },
  { text: "overloaded",               cooldownMs: COOLDOWN.overloaded },
  { text: "server_is_overloaded",     cooldownMs: COOLDOWN.overloaded },
  { text: "service_unavailable",      cooldownMs: COOLDOWN.overloaded },

  // --- Status-based rules (fallback when text doesn't match) ---
  { status: 401, cooldownMs: COOLDOWN.long },
  { status: 402, cooldownMs: COOLDOWN.long },
  { status: 403, cooldownMs: COOLDOWN.long },
  { status: 404, cooldownMs: COOLDOWN.long },
  { status: 406, cooldownMs: COOLDOWN.capability },
  { status: 429, backoff: true },
  { status: 500, cooldownMs: COOLDOWN.overloaded },
  { status: 502, cooldownMs: COOLDOWN.overloaded },
  { status: 503, cooldownMs: COOLDOWN.overloaded },
  { status: 504, cooldownMs: COOLDOWN.overloaded },
];

// Backward compat: COOLDOWN_MS object (used by index.js re-export)
export const COOLDOWN_MS = {
  unauthorized: COOLDOWN.long,
  paymentRequired: COOLDOWN.long,
  notFound: COOLDOWN.long,
  transient: TRANSIENT_COOLDOWN_MS,
  requestNotAllowed: COOLDOWN.short,
};
