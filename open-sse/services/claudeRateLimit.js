// Reads Anthropic's 429 response headers into a precise lock: when the
// limit lifts and whether it covers the whole account or only this model.
//
// Max/Pro accounts (OAuth) answer with the "unified" limiter headers. A
// rejected five_hour or seven_day claim blocks every model on the account
// until the reset; other claims (per-model weekly limits) block one model.
// Console API keys answer with retry-after and per-minute *-reset headers,
// scoped to the model the request named.

const UNIFIED_STATUS = "anthropic-ratelimit-unified-status";
const UNIFIED_RESET = "anthropic-ratelimit-unified-reset";
const UNIFIED_CLAIM = "anthropic-ratelimit-unified-representative-claim";
const ACCOUNT_WIDE_CLAIMS = new Set(["five_hour", "seven_day"]);
const PER_MINUTE_LIMITS = ["requests", "tokens", "input-tokens", "output-tokens"];

// A reset further out than this is treated as bogus and ignored.
export const MAX_HEADER_RESET_MS = 8 * 24 * 60 * 60 * 1000;

const UTILIZATION_HEADERS = {
  weekly: {
    utilization: "anthropic-ratelimit-unified-7d-utilization",
    reset: "anthropic-ratelimit-unified-7d-reset",
  },
  session: {
    utilization: "anthropic-ratelimit-unified-5h-utilization",
    reset: "anthropic-ratelimit-unified-5h-reset",
  },
};
const UTILIZATION_PERCENT_SCALE = 100;
const UTILIZATION_PERCENT_DECIMALS = 2;
const UTILIZATION_PERCENT_FACTOR = 10 ** UTILIZATION_PERCENT_DECIMALS;

function header(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  return headers[name] ?? headers[name.toLowerCase()] ?? null;
}

function parseUtilizationPercent(raw) {
  if (raw === null || raw === undefined) return null;
  const fraction = Number(String(raw).trim());
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
  return Math.round(fraction * UTILIZATION_PERCENT_SCALE * UTILIZATION_PERCENT_FACTOR) / UTILIZATION_PERCENT_FACTOR;
}

function parseResetHeaderMs(raw) {
  if (raw === null || raw === undefined) return null;
  const seconds = Number(String(raw).trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.round(seconds * 1000);
}

/**
 * Reads Anthropic's unified utilization headers from any response, success or error.
 * @returns {{ weekly: null | { utilization: number, resetsAtMs: number | null }, session: null | { utilization: number, resetsAtMs: number | null } }}
 */
export function parseClaudeUtilizationHeaders(headers) {
  const windows = { weekly: null, session: null };
  if (!headers) return windows;
  for (const [window, names] of Object.entries(UTILIZATION_HEADERS)) {
    const utilization = parseUtilizationPercent(header(headers, names.utilization));
    if (utilization === null) continue;
    windows[window] = {
      utilization,
      resetsAtMs: parseResetHeaderMs(header(headers, names.reset)),
    };
  }
  return windows;
}

function retryAfterMs(headers, nowMs) {
  const ms = parseFloat(header(headers, "retry-after-ms") ?? "");
  if (Number.isFinite(ms) && ms > 0) return ms;
  const raw = header(headers, "retry-after");
  if (!raw) return null;
  const sec = parseFloat(raw);
  if (Number.isFinite(sec)) return sec > 0 ? sec * 1000 : null;
  const at = Date.parse(raw);
  return Number.isFinite(at) && at > nowMs ? at - nowMs : null;
}

function perMinuteResetMs(headers) {
  let latest = null;
  for (const limit of PER_MINUTE_LIMITS) {
    if (header(headers, `anthropic-ratelimit-${limit}-remaining`) !== "0") continue;
    const at = Date.parse(header(headers, `anthropic-ratelimit-${limit}-reset`) ?? "");
    if (Number.isFinite(at) && (latest === null || at > latest)) latest = at;
  }
  return latest;
}

/**
 * @returns {null | { resetsAtMs: number, scope: "account" | "model", claim: string | null }}
 */
export function parseAnthropicRateLimit(headers, status, nowMs = Date.now()) {
  if (status !== 429 || !headers) return null;

  const rejected = header(headers, UNIFIED_STATUS) === "rejected";
  const claim = header(headers, UNIFIED_CLAIM) || null;
  const wait = retryAfterMs(headers, nowMs);

  let resetsAtMs = null;
  if (wait !== null) resetsAtMs = nowMs + wait;
  if (resetsAtMs === null && rejected) {
    const sec = Number(header(headers, UNIFIED_RESET));
    if (Number.isFinite(sec) && sec > 0) resetsAtMs = sec * 1000;
  }
  if (resetsAtMs === null) resetsAtMs = perMinuteResetMs(headers);
  if (resetsAtMs === null || resetsAtMs <= nowMs || resetsAtMs - nowMs > MAX_HEADER_RESET_MS) return null;

  const scope = rejected && ACCOUNT_WIDE_CLAIMS.has(claim) ? "account" : "model";
  return { resetsAtMs: Math.ceil(resetsAtMs), scope, claim };
}
