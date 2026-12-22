import { formatUsd as sharedFormatUsd } from "@/shared/utils/format.js";

export const PERIOD_OPTIONS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

export const SCOPE_OPTIONS = [
  { value: "all", label: "Everything" },
  { value: "provider", label: "Provider" },
  { value: "model", label: "Model" },
];

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/;
const PROVIDER_TARGET_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const MODEL_TARGET_RE = /^\S{1,200}$/;

let keySeq = 0;
export function nextRuleKey() {
  keySeq += 1;
  return `rule-${keySeq}`;
}

export function formatUsd(value) {
  return sharedFormatUsd(Number(value) || 0);
}

export function pctOf(used, amount) {
  const limit = Number(amount) || 0;
  if (limit <= 0) return 0;
  return Math.min(100, Math.round(((Number(used) || 0) / limit) * 100));
}

export function barColor(pct) {
  if (pct >= 100) return "bg-danger";
  if (pct >= 80) return "bg-warning";
  return "bg-highlight";
}

export function formatResetAt(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}, ${hh}:${mm} UTC`;
}

export function resetIn(iso, nowMs = Date.now()) {
  if (!iso) return "";
  const target = new Date(iso).getTime();
  if (!Number.isFinite(target)) return "";
  const diff = target - nowMs;
  if (diff <= 0) return "resets soon";
  const days = Math.floor(diff / 86400000);
  if (days >= 1) return `resets in ${days}d`;
  const hours = Math.floor(diff / 3600000);
  if (hours >= 1) return `resets in ${hours}h`;
  return `resets in ${Math.max(1, Math.ceil(diff / 60000))}m`;
}

export function deriveUsername(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export function usernameError(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!username) return "Username is required";
  if (!USERNAME_RE.test(username)) return "2-32 characters: letters, digits, dot, underscore, hyphen";
  return "";
}

export function randomPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return out;
}

export function providerLabel(id, catalog) {
  if (!id) return "";
  const found = (catalog?.providers || []).find((item) => item.id === id);
  return found?.label || id;
}

export function modelLabel(id, catalog) {
  if (!id) return "";
  const found = (catalog?.models || []).find((item) => item.id === id || item.model === id);
  return found?.model || found?.id || id;
}

export function draftFromLimits(limits) {
  const rules = (limits?.rules || []).map((rule) => ({
    key: nextRuleKey(),
    scope: rule.scope || "all",
    target: rule.target || "",
    amount: rule.amount != null ? String(rule.amount) : "",
    period: rule.period || "month",
  }));
  const blocked = {
    providers: [...(limits?.blocked?.providers || [])],
    models: [...(limits?.blocked?.models || [])],
  };
  const allowOnly = {
    providers: [...(limits?.allowOnly?.providers || [])],
    models: [...(limits?.allowOnly?.models || [])],
  };
  const hasBlock = blocked.providers.length > 0 || blocked.models.length > 0;
  const hasAllow = allowOnly.providers.length > 0 || allowOnly.models.length > 0;
  const restrictionMode = hasBlock ? "block" : hasAllow ? "allow" : "none";
  return { rules, blocked, allowOnly, restrictionMode };
}

export function draftToPayload(draft) {
  return {
    rules: (draft?.rules || []).map((rule) => ({
      scope: rule.scope,
      target: rule.scope === "all" ? "" : String(rule.target || "").trim(),
      amount: Number(rule.amount),
      period: rule.period,
    })),
    blocked: {
      providers: [...((draft?.blocked?.providers) || [])],
      models: [...((draft?.blocked?.models) || [])],
    },
    allowOnly: {
      providers: [...((draft?.allowOnly?.providers) || [])],
      models: [...((draft?.allowOnly?.models) || [])],
    },
  };
}

export function amountError(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "Enter an amount";
  if (!/^\d*\.?\d*$/.test(raw)) return "Enter a valid amount";
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) return "Amount must be greater than 0";
  if (amount > 100000) return "Amount too large (max 100000)";
  const cents = amount * 100;
  if (Math.abs(cents - Math.round(cents)) > 1e-7) return "At most 2 decimals";
  return "";
}

export function validateDraft(draft) {
  const rules = draft?.rules || [];
  const errors = [];
  if (rules.length > 50) errors.push("At most 50 limit rules are allowed.");

  const seen = new Set();
  const ruleErrors = rules.map((rule) => {
    const scope = rule.scope;
    const target = String(rule.target || "").trim();
    if (scope !== "all") {
      if (!target) return scope === "provider" ? "Choose a provider" : "Choose a model";
      if (scope === "provider" && !PROVIDER_TARGET_RE.test(target.toLowerCase())) return "Invalid provider id";
      if (scope === "model" && !MODEL_TARGET_RE.test(target)) return "Invalid model id";
    }
    const amountMessage = amountError(rule.amount);
    if (amountMessage) return amountMessage;
    const normalizedTarget = scope === "provider" ? target.toLowerCase() : target;
    const dedupeKey = `${scope}|${scope === "all" ? "" : normalizedTarget}|${rule.period}`;
    if (seen.has(dedupeKey)) return "Duplicate limit for this scope and period";
    seen.add(dedupeKey);
    return "";
  });

  const blocked = draft?.blocked || {};
  const allowOnly = draft?.allowOnly || {};
  const hasBlock = (blocked.providers?.length || 0) + (blocked.models?.length || 0) > 0;
  const hasAllow = (allowOnly.providers?.length || 0) + (allowOnly.models?.length || 0) > 0;
  if (hasBlock && hasAllow) errors.push("Use either blocked or allowed-only lists, not both.");

  return {
    ok: errors.length === 0 && ruleErrors.every((message) => !message),
    ruleErrors,
    errors,
  };
}

export function describeLimits(draft, catalog) {
  const rules = draft?.rules || [];
  const overall = [];
  const scoped = new Map();
  for (const rule of rules) {
    const amount = Number(rule.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const period = rule.period || "month";
    const part = `${formatUsd(amount)} per ${period}`;
    if (rule.scope === "all") {
      overall.push(part);
      continue;
    }
    const target = String(rule.target || "").trim();
    if (!target) continue;
    const scopeKey = rule.scope === "provider" ? "provider" : "model";
    const mapKey = `${scopeKey}|${target}`;
    if (!scoped.has(mapKey)) {
      const label = scopeKey === "provider" ? providerLabel(target, catalog) : modelLabel(target, catalog);
      scoped.set(mapKey, { label, parts: [] });
    }
    scoped.get(mapKey).parts.push(part);
  }

  const sentences = [];
  if (overall.length) sentences.push(`Max ${overall.join(" and ")} overall.`);
  for (const item of scoped.values()) {
    sentences.push(`${item.label} max ${item.parts.join(" and ")}.`);
  }

  const blocked = draft?.blocked || {};
  const allowOnly = draft?.allowOnly || {};
  if (blocked.providers?.length) {
    sentences.push(`Blocked: ${blocked.providers.map((id) => providerLabel(id, catalog)).join(", ")}.`);
  }
  if (blocked.models?.length) {
    sentences.push(`Blocked models: ${blocked.models.map((id) => modelLabel(id, catalog)).join(", ")}.`);
  }
  if (allowOnly.providers?.length) {
    sentences.push(`Only allowed: ${allowOnly.providers.map((id) => providerLabel(id, catalog)).join(", ")}.`);
  }
  if (allowOnly.models?.length) {
    sentences.push(`Only allowed models: ${allowOnly.models.map((id) => modelLabel(id, catalog)).join(", ")}.`);
  }
  if (!sentences.length) return "No limits. This account can spend without a cap.";
  return sentences.join(" ");
}

export function limitsSummary(limits, catalog) {
  return describeLimits(draftFromLimits(limits), catalog);
}

export function pickMostUsedRule(rules) {
  if (!Array.isArray(rules) || rules.length === 0) return null;
  return rules.reduce((best, rule) => {
    if (!best) return rule;
    if ((rule.pct || 0) > (best.pct || 0)) return rule;
    if ((rule.pct || 0) === (best.pct || 0) && (rule.used || 0) > (best.used || 0)) return rule;
    return best;
  }, null);
}

export function formatDateShort(iso) {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function formatDateTime(iso) {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}, ${hh}:${mm} UTC`;
}

export function ruleLabel(rule, catalog) {
  const period = rule.period || "month";
  const cap = period.charAt(0).toUpperCase() + period.slice(1);
  if (rule.scope === "all") return `${cap} total`;
  if (rule.scope === "provider") return `${providerLabel(rule.target, catalog)} - ${cap.toLowerCase()}`;
  return `${rule.target} - ${cap.toLowerCase()}`;
}
