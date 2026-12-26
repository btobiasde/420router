import { parseAnthropicRateLimit } from "../services/claudeRateLimit.js";
import { ERROR_TYPES, DEFAULT_ERROR_MESSAGES } from "../config/errorConfig.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Build OpenAI-compatible error response body
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @returns {object} Error response object
 */
export function buildErrorBody(statusCode, message) {
  const errorInfo = ERROR_TYPES[statusCode] || 
    (statusCode >= 500 
      ? { type: "server_error", code: "internal_server_error" }
      : { type: "invalid_request_error", code: "" });

  return {
    error: {
      message: message || DEFAULT_ERROR_MESSAGES[statusCode] || "An error occurred",
      type: errorInfo.type,
      code: errorInfo.code
    }
  };
}

/**
 * Create error Response object (for non-streaming)
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @returns {Response} HTTP Response object
 */
export function errorResponse(statusCode, message, extraHeaders = null) {
  return new Response(JSON.stringify(buildErrorBody(statusCode, message)), {
    status: statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      ...extraHeaders
    }
  });
}

/**
 * Write error to SSE stream (for streaming)
 * @param {WritableStreamDefaultWriter} writer - Stream writer
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 */
export async function writeStreamError(writer, statusCode, message) {
  const errorBody = buildErrorBody(statusCode, message);
  const encoder = new TextEncoder();
  await writer.write(encoder.encode(`data: ${JSON.stringify(errorBody)}\n\n`));
}

/**
 * Parse upstream provider error response
 * @param {Response} response - Fetch response from provider
 * @param {object} [executor] - Optional executor with parseError() override for provider-specific parsing
 * @returns {Promise<{statusCode: number, message: string, resetsAtMs?: number}>}
 */
// Pull the Google RPC message out of a Cloud Code JSON body.
// validation_url is the account-check link the IDE hides.
// subscriptionHint is appended only for Gemini CLI, where #3501 means the
// consumer subscription has to be used through Antigravity.
export function googleRpcMessage(bodyText, fallback = "", subscriptionHint = "") {
  const base = typeof fallback === "string" ? fallback : "";
  if (!bodyText || typeof bodyText !== "string") return { message: base, retryAfter: undefined };
  try {
    const parsed = JSON.parse(bodyText);
    const err = parsed?.error;
    let message = typeof err?.message === "string" && err.message.trim() ? err.message.trim() : base;
    let retryAfter;
    const details = Array.isArray(err?.details) ? err.details : [];
    for (const detail of details) {
      const type = String(detail?.["@type"] || "");
      if (type.endsWith("RetryInfo") && detail.retryDelay) retryAfter = detail.retryDelay;
      if (!type.endsWith("ErrorInfo")) continue;
      const url = detail.metadata?.validation_url;
      if (typeof url === "string" && url.startsWith("https://") && !message.includes(url)) {
        message = `${message} ${url}`.trim();
      }
      if (detail.reason === "SUBSCRIPTION_REQUIRED" && subscriptionHint && !message.includes(subscriptionHint)) {
        message = `${message} ${subscriptionHint}`.trim();
      }
    }
    return { message: message || base, retryAfter };
  } catch {
    return { message: base || bodyText, retryAfter: undefined };
  }
}

const EMPTY_MESSAGE = /^\s*(error)?\s*$/i;

/**
 * Text for the error log. Anthropic answers a subscription limit with the bare
 * message "Error"; which limit was hit and until when is only in the headers.
 */
export function describeUpstreamError(message, status, headers, nowMs = Date.now()) {
  const raw = typeof message === "string" ? message : JSON.stringify(message ?? "");
  let detail = raw;
  let type = null;
  try {
    const json = JSON.parse(raw);
    detail = json?.error?.message ?? json?.message ?? (typeof json?.error === "string" ? json.error : raw);
    type = json?.error?.type || null;
  } catch { /* plain text */ }
  if (typeof detail !== "string" || !EMPTY_MESSAGE.test(detail)) return raw;

  const limit = parseAnthropicRateLimit(headers, status, nowMs);
  if (limit) {
    const minutes = Math.max(1, Math.ceil((limit.resetsAtMs - nowMs) / 60000));
    const wait = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    return `Rate limited${limit.claim ? ` (${limit.claim})` : ""}, resets in ${wait}`;
  }
  return `HTTP ${status}${type ? ` ${type}` : ""} without a message from the provider`;
}

export async function parseUpstreamError(response, executor = null) {
  let bodyText = "";
  try {
    bodyText = await response.text();
  } catch {
    bodyText = "";
  }

  // Let executor-specific parser extract provider-specific fields (e.g. codex resetsAtMs)
  if (executor && typeof executor.parseError === "function") {
    try {
      const parsed = executor.parseError(response, bodyText);
      if (parsed && typeof parsed === "object") {
        const msg = parsed.message || DEFAULT_ERROR_MESSAGES[response.status] || `Upstream error: ${response.status}`;
        return { statusCode: parsed.status || response.status, message: msg, resetsAtMs: parsed.resetsAtMs, lockScope: parsed.lockScope };
      }
    } catch { /* fall through to default parsing */ }
  }

  let message = "";
  try {
    const json = JSON.parse(bodyText);
    message = json.error?.message || json.message || json.error || bodyText;
  } catch {
    message = bodyText;
  }

  const messageStr = typeof message === "string" ? message : JSON.stringify(message);
  const finalMessage = messageStr || DEFAULT_ERROR_MESSAGES[response.status] || `Upstream error: ${response.status}`;

  return { statusCode: response.status, message: finalMessage };
}

/**
 * Create error result for chatCore handler
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @param {number} [resetsAtMs] - Optional precise cooldown expiry (ms epoch) for provider-specific quota errors
 * @returns {{ success: false, status: number, error: string, response: Response, resetsAtMs?: number }}
 */
export function createErrorResult(statusCode, message, resetsAtMs, extraHeaders = null, lockScope = null) {
  return {
    success: false,
    status: statusCode,
    error: message,
    resetsAtMs,
    lockScope,
    response: errorResponse(statusCode, message, extraHeaders)
  };
}

/**
 * Create unavailable response when all accounts are rate limited
 * @param {number} statusCode - Original error status code
 * @param {string} message - Error message (without retry info)
 * @param {string} retryAfter - ISO timestamp when earliest account becomes available
 * @param {string} retryAfterHuman - Human-readable retry info e.g. "reset after 30s"
 * @returns {Response}
 */
export function unavailableResponse(statusCode, message, retryAfter, retryAfterHuman, extraHeaders = null) {
  const retryAfterSec = Math.max(Math.ceil((new Date(retryAfter).getTime() - Date.now()) / 1000), 1);
  const msg = `${message} (${retryAfterHuman})`;
  return new Response(
    JSON.stringify({ error: { message: msg } }),
    {
      status: statusCode,
      headers: {
        ...extraHeaders,
        "Content-Type": "application/json",
        // Intentionally mis-cased to prevent duplicate headers
        "retry-after": String(retryAfterSec)
      }
    }
  );
}

/**
 * Every account of a provider is rate limited. Answers 429 in Anthropic's
 * error shape with the exact wait until the first account frees:
 * retry-after (seconds) and x-should-retry: true, so a client that waits on
 * rate limits resends by itself. Upstream headers of one account are not
 * forwarded, they describe that account only, not the pool.
 */
export function rateLimitedResponse(provider, model, retryAfter, retryAfterHuman) {
  const untilMs = new Date(retryAfter).getTime();
  const retryAfterSec = Number.isFinite(untilMs) ? Math.max(Math.ceil((untilMs - Date.now()) / 1000), 1) : 60;
  // The time alone is ambiguous for a reset that is a day or more away.
  const iso = Number.isFinite(untilMs) ? new Date(untilMs).toISOString() : null;
  const when = iso ? `${untilMs - Date.now() >= DAY_MS ? `${iso.slice(0, 10)} ` : ""}${iso.slice(11, 16)} UTC` : "soon";
  const message = `All ${provider} accounts are rate limited for ${model}. The first one frees ${retryAfterHuman || "soon"} (${when}).`;
  return new Response(
    JSON.stringify({ type: "error", error: { type: "rate_limit_error", message } }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "retry-after": String(retryAfterSec),
        "x-should-retry": "true",
      },
    }
  );
}

/**
 * Every usable account is outside its allowed usage hours. A 429 lets combos
 * move on to their next model; x-should-retry: false keeps a client from
 * waiting for days until the account opens again.
 */
export function offHoursResponse(message, opensAt) {
  const waitMs = new Date(opensAt).getTime() - Date.now();
  return new Response(
    JSON.stringify({ type: "error", error: { type: "rate_limit_error", message } }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "retry-after": String(Math.max(Math.ceil(waitMs / 1000), 1) || 60),
        "x-should-retry": "false",
      },
    }
  );
}

/**
 * Format provider error with context
 * @param {Error} error - Original error
 * @param {string} provider - Provider name
 * @param {string} model - Model name
 * @param {number|string} statusCode - HTTP status code or error code
 * @returns {string} Formatted error message
 */
export function formatProviderError(error, provider, model, statusCode) {
  const code = statusCode || error.code || "FETCH_FAILED";
  const message = error.message || "Unknown error";
  // Expose low-level cause (e.g. UND_ERR_SOCKET, ECONNRESET, ETIMEDOUT) for diagnosing fetch failures
  const causeCode = error.cause?.code;
  const causeMsg = error.cause?.message;
  const causeStr = causeCode || causeMsg ? ` (cause: ${[causeCode, causeMsg].filter(Boolean).join(": ")})` : "";
  return `[${code}]: ${message}${causeStr}`;
}
