import { parseClaudeUtilizationHeaders } from "./claudeRateLimit.js";

// Per-account usage caps for Claude connections. A cap is an absolute
// utilization percentage for one of Anthropic's reported windows. Once the
// reported utilization reaches the cap the router skips the account until the
// window resets. Live values come from response headers; the cached usage
// endpoint result is the fallback when no header was seen yet.

export const USAGE_CAP_WINDOWS = ["weekly", "session"];
export const MIN_CAP_PERCENT = 1;
export const MAX_CAP_PERCENT = 100;
export const USAGE_CAP_REACHED_ERROR = "Usage cap reached";

const LIVE_UTILIZATION_KEY = "__claudeUtilizationByConnection";
const MAX_UTILIZATION_PERCENT = 100;
const QUOTA_KEYS = {
  weekly: "weekly (7d)",
  session: "session (5h)",
};
const CAP_KEYS = new Set(["enabled", "weekly", "session", "allowOverflow"]);

export function getClaudeUtilizationStore() {
  if (!globalThis[LIVE_UTILIZATION_KEY]) globalThis[LIVE_UTILIZATION_KEY] = new Map();
  return globalThis[LIVE_UTILIZATION_KEY];
}

export function recordClaudeUtilization(connectionId, headers, nowMs = Date.now()) {
  if (!connectionId || !headers) return;
  const parsed = parseClaudeUtilizationHeaders(headers);
  if (!parsed.weekly && !parsed.session) return;
  const store = getClaudeUtilizationStore();
  const previous = store.get(connectionId);
  store.set(connectionId, {
    weekly: parsed.weekly || previous?.weekly || null,
    session: parsed.session || previous?.session || null,
    updatedAt: nowMs,
  });
  notifyHeaderReading(connectionId, parsed);
}

// The event log listens here; it must never affect the request.
function notifyHeaderReading(connectionId, windows) {
  try {
    globalThis.__claudeHeaderObserver?.(connectionId, windows);
  } catch (error) {
    console.warn(`[UsageCaps] header observer failed: ${error.message}`);
  }
}

export function getLiveClaudeUtilization(connectionId) {
  if (!connectionId) return null;
  return getClaudeUtilizationStore().get(connectionId) || null;
}

export function clearLiveClaudeUtilization(connectionId) {
  if (!connectionId) return;
  getClaudeUtilizationStore().delete(connectionId);
}

function toMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function quotaToWindow(quota) {
  if (!quota || typeof quota.used !== "number" || !Number.isFinite(quota.used)) return null;
  return { utilization: quota.used, resetsAtMs: toMs(quota.resetAt) };
}

export function usageFromClaudeQuotas(quotas) {
  if (!quotas || typeof quotas !== "object") return { weekly: null, session: null };
  return {
    weekly: quotaToWindow(quotas[QUOTA_KEYS.weekly]),
    session: quotaToWindow(quotas[QUOTA_KEYS.session]),
  };
}

export function mergeClaudeUsage(live, cachedQuotas) {
  const cached = usageFromClaudeQuotas(cachedQuotas);
  return {
    weekly: live?.weekly || cached.weekly || null,
    session: live?.session || cached.session || null,
  };
}

function windowState(cap, windowUsage, nowMs, enabled) {
  if (!windowUsage || typeof windowUsage.utilization !== "number" || !Number.isFinite(windowUsage.utilization)) return null;
  const until = toMs(windowUsage.resetsAtMs);
  const expired = until !== null && until <= nowMs;
  const utilization = expired
    ? 0
    : Math.max(0, Math.min(MAX_UTILIZATION_PERCENT, windowUsage.utilization));
  const capValue = typeof cap === "number" && Number.isFinite(cap) ? cap : null;
  const capped = enabled && !expired && capValue !== null && utilization >= capValue;
  return {
    cap: capValue,
    utilization,
    capped,
    until: expired ? null : until,
  };
}

export function evaluateUsageCapState(caps, usage, nowMs = Date.now()) {
  const enabled = caps?.enabled === true;
  const windows = {};
  const cappedWindows = [];
  for (const window of USAGE_CAP_WINDOWS) {
    const state = windowState(caps?.[window], usage?.[window], nowMs, enabled);
    windows[window] = state;
    if (state?.capped) cappedWindows.push({ window, ...state });
  }
  if (!enabled || cappedWindows.length === 0) {
    return {
      enabled,
      capped: false,
      until: null,
      window: null,
      utilization: null,
      cap: null,
      windows,
    };
  }
  cappedWindows.sort((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity));
  const first = cappedWindows[0];
  return {
    enabled,
    capped: true,
    until: first.until,
    window: first.window,
    utilization: first.utilization,
    cap: first.cap,
    windows,
  };
}

export function evaluateUsageCap(caps, usage, nowMs = Date.now()) {
  const state = evaluateUsageCapState(caps, usage, nowMs);
  return {
    capped: state.capped,
    until: state.until,
    window: state.window,
    utilization: state.utilization,
    cap: state.cap,
  };
}

export function normalizeUsageCaps(input) {
  const validNumber = (value) => typeof value === "number" && Number.isFinite(value);
  return {
    enabled: input?.enabled === true,
    weekly: validNumber(input?.weekly) ? input.weekly : null,
    session: validNumber(input?.session) ? input.session : null,
    allowOverflow: input?.allowOverflow === true,
  };
}

export function validateUsageCaps(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false };
  for (const key of Object.keys(input)) {
    if (!CAP_KEYS.has(key)) return { ok: false };
  }
  if (input.enabled !== undefined && typeof input.enabled !== "boolean") return { ok: false };
  if (input.allowOverflow !== undefined && typeof input.allowOverflow !== "boolean") return { ok: false };
  for (const window of USAGE_CAP_WINDOWS) {
    const value = input[window];
    if (value === undefined || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false };
    if (value < MIN_CAP_PERCENT || value > MAX_CAP_PERCENT) return { ok: false };
  }
  return { ok: true, value: normalizeUsageCaps(input) };
}
