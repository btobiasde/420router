export const LIMIT_PERIODS = ["day", "week", "month"];
export const LIMIT_SCOPES = ["all", "provider", "model"];
export const MAX_LIMIT_RULES = 50;
export const MAX_LIMIT_AMOUNT = 100000;
export const USAGE_CACHE_TTL_MS = 15000;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PERIOD_LABELS = { day: "Daily", week: "Weekly", month: "Monthly" };

export function emptyLimits() {
  return { rules: [], blocked: { providers: [], models: [] }, allowOnly: { providers: [], models: [] } };
}

function cleanList(value, { lowercase = false } = {}) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normalized = lowercase ? trimmed.toLowerCase() : trimmed;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

// Tolerant read for stored JSON. Strict input validation lives in validate.js.
export function normalizeLimits(raw) {
  let source = raw;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      source = null;
    }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) return emptyLimits();
  const rules = [];
  const seen = new Set();
  if (Array.isArray(source.rules)) {
    for (const item of source.rules) {
      if (!item || typeof item !== "object") continue;
      const scope = LIMIT_SCOPES.includes(item.scope) ? item.scope : "all";
      const period = LIMIT_PERIODS.includes(item.period) ? item.period : "month";
      const amount = Number(item.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_LIMIT_AMOUNT) continue;
      const rawTarget = scope === "all" ? "" : String(item.target || "").trim();
      const target = scope === "provider" ? rawTarget.toLowerCase() : rawTarget;
      if (scope !== "all" && !target) continue;
      const dedupeKey = `${scope}|${target}|${period}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rules.push({ scope, target, amount, period });
      if (rules.length >= MAX_LIMIT_RULES) break;
    }
  }
  const blocked = source.blocked && typeof source.blocked === "object" ? source.blocked : {};
  const allowOnly = source.allowOnly && typeof source.allowOnly === "object" ? source.allowOnly : {};
  return {
    rules,
    blocked: {
      providers: cleanList(blocked.providers, { lowercase: true }),
      models: cleanList(blocked.models),
    },
    allowOnly: {
      providers: cleanList(allowOnly.providers, { lowercase: true }),
      models: cleanList(allowOnly.models),
    },
  };
}

export function windowStartDate(period, now = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  if (period === "day") return new Date(Date.UTC(year, month, day));
  if (period === "week") {
    const date = new Date(Date.UTC(year, month, day));
    const offset = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - offset);
    return date;
  }
  return new Date(Date.UTC(year, month, 1));
}

export function windowEndDate(period, now = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  if (period === "day") return new Date(Date.UTC(year, month, day + 1));
  if (period === "week") {
    const start = windowStartDate("week", now);
    start.setUTCDate(start.getUTCDate() + 7);
    return start;
  }
  return new Date(Date.UTC(year, month + 1, 1));
}

export function windowStartIso(period, now = new Date()) {
  return windowStartDate(period, now).toISOString();
}

export function windowEndIso(period, now = new Date()) {
  return windowEndDate(period, now).toISOString();
}

export function formatUsd(value) {
  const n = Number(value) || 0;
  return `$${n.toFixed(2)}`;
}

export function roundUsd(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function formatUtcReset(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const month = MONTHS[date.getUTCMonth()];
  const day = date.getUTCDate();
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${month} ${day}, ${hh}:${mm} UTC`;
}

export function resetInLabel(resetsAtIso, nowMs = Date.now()) {
  const resetsAt = new Date(resetsAtIso).getTime();
  if (!Number.isFinite(resetsAt)) return "";
  const diff = resetsAt - nowMs;
  if (diff <= 0) return "resets soon";
  const days = Math.floor(diff / 86400000);
  if (days >= 1) return `resets in ${days}d`;
  const hours = Math.floor(diff / 3600000);
  if (hours >= 1) return `resets in ${hours}h`;
  const minutes = Math.max(1, Math.ceil(diff / 60000));
  return `resets in ${minutes}m`;
}

// `routes` maps a target written as a router id ("cc/claude-opus-5-6") to the
// provider and model it stands for, see enforce.js.
export function modelMatches(model, target, { provider, routes } = {}) {
  if (typeof model !== "string" || typeof target !== "string" || !target) return false;
  const route = routes?.get(target);
  if (route && route.model === model && normalizedProvider(route.provider) === normalizedProvider(provider)) return true;
  if (model === target) return true;
  return model.endsWith(`/${target}`);
}

function normalizedProvider(provider) {
  return provider == null ? "" : String(provider).trim().toLowerCase();
}

export function ruleUsageKey(rule) {
  return `${rule.period}|${rule.scope}|${rule.target || ""}`;
}

export function ruleAppliesToRequest(rule, { provider, model, routes } = {}) {
  if (!rule) return false;
  if (rule.scope === "all") return true;
  if (rule.scope === "provider") {
    const p = normalizedProvider(provider);
    return !!p && p === normalizedProvider(rule.target);
  }
  if (rule.scope === "model") {
    return !!model && modelMatches(model, rule.target, { provider, routes });
  }
  return false;
}

export function restrictionDenial(limits, { provider, model, routes } = {}) {
  const normalized = normalizeLimits(limits);
  const p = normalizedProvider(provider);
  const blocked = normalized.blocked;
  const allowOnly = normalized.allowOnly;

  if (p && blocked.providers.includes(p)) {
    return { status: 403, message: "Model not allowed for this account" };
  }
  if (model && blocked.models.some((target) => modelMatches(model, target, { provider, routes }))) {
    return { status: 403, message: "Model not allowed for this account" };
  }
  if (allowOnly.providers.length && p && !allowOnly.providers.includes(p)) {
    return { status: 403, message: "Model not allowed for this account" };
  }
  if (allowOnly.models.length && model && !allowOnly.models.some((target) => modelMatches(model, target, { provider, routes }))) {
    return { status: 403, message: "Model not allowed for this account" };
  }
  return null;
}

export function ruleDenialMessage(rule, now = new Date()) {
  const periodLabel = PERIOD_LABELS[rule.period] || "Monthly";
  const resets = formatUtcReset(windowEndIso(rule.period, now));
  const amount = formatUsd(rule.amount);
  if (rule.scope === "all") {
    return `${periodLabel} limit reached (${amount}). Resets ${resets}.`;
  }
  if (rule.scope === "provider") {
    return `${periodLabel} limit for ${rule.target} reached (${amount}). Resets ${resets}.`;
  }
  return `${periodLabel} limit for ${rule.target} reached (${amount}). Resets ${resets}.`;
}

// usedForKey(rule) returns USD spent in the rule's current window.
// When provider/model are omitted (early guard phase) only "all" rules apply.
export function denialForLimits({ limits, provider, model, routes, usedForKey = () => 0, now = new Date() }) {
  const normalized = normalizeLimits(limits);
  if (provider || model) {
    const restriction = restrictionDenial(normalized, { provider, model, routes });
    if (restriction) return restriction;
  }
  for (const rule of normalized.rules) {
    if (!ruleAppliesToRequest(rule, { provider, model, routes })) continue;
    const used = Number(usedForKey(rule)) || 0;
    if (used >= rule.amount) {
      return { status: 429, message: ruleDenialMessage(rule, now), rule };
    }
  }
  return null;
}

// Legacy token-based helpers. Kept for old routes and the existing
// access-limits test; spend-limit enforcement no longer uses them.
export function monthStartIso(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function inheritedLimit(value, fallback) {
  if (value === -1) return null;
  if (value != null) return value;
  return fallback ?? null;
}

export function resolveCaps(user, plan) {
  if (!user || user.role === "admin") return null;
  const tokenLimit = inheritedLimit(user.tokenLimit, plan?.tokenLimit ?? null);
  const providerLimits = user.providerLimits != null
    ? user.providerLimits
    : (plan?.providerLimits || {});
  return { tokenLimit, providerLimits };
}

export function denialForUsage(caps, usageByProvider) {
  if (!caps) return null;
  const usage = usageByProvider || {};
  let total = 0;
  for (const tokens of Object.values(usage)) total += Number(tokens) || 0;
  for (const [provider, cap] of Object.entries(caps.providerLimits || {})) {
    if (cap == null) continue;
    const used = Number(usage[provider]) || 0;
    if (used >= cap) {
      return {
        status: 429,
        message: `Monthly token limit reached for ${provider}`,
      };
    }
  }
  if (caps.tokenLimit != null && total >= caps.tokenLimit) {
    return { status: 429, message: "Monthly token limit reached" };
  }
  return null;
}
