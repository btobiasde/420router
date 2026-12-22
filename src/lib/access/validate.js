import { LIMIT_PERIODS, LIMIT_SCOPES, MAX_LIMIT_RULES, MAX_LIMIT_AMOUNT, emptyLimits } from "./limits.js";

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;
const PROVIDER = /^[a-z0-9][a-z0-9._-]{0,40}$/;
const LIMIT_PROVIDER = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const MODEL_TARGET = /^\S{1,200}$/;
const NAME = /^.{1,64}$/;
const NOTE_MAX = 500;

export function parseUsername(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!USERNAME.test(username)) {
    throw new Error("Username must be 2-32 characters: letters, digits, dot, underscore, hyphen");
  }
  return username;
}

export function parsePassword(value) {
  const password = typeof value === "string" ? value : "";
  if (password.length < 8 || password.length > 200) {
    throw new Error("Password must be at least 8 characters");
  }
  return password;
}

export function parseName(value) {
  const name = String(value || "").trim();
  if (!NAME.test(name)) throw new Error("Name is required");
  return name;
}

export function parseNote(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error("Note must be text");
  const text = value.trim();
  if (text.length > NOTE_MAX) throw new Error(`Note must be at most ${NOTE_MAX} characters`);
  return text || null;
}

export function parseTokenLimit(value, { allowUnlimited = false } = {}) {
  if (value === null || value === undefined || value === "") return null;
  if (allowUnlimited && (value === -1 || value === "unlimited")) return -1;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000_000_000) {
    throw new Error("Token limit must be a whole number");
  }
  return n;
}

export function parseProviderLimits(value, { allowNull = false } = {}) {
  if (value === null || value === undefined || value === "") {
    if (allowNull) return null;
    return {};
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Provider limits must be an object");
  }
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    const id = String(key || "").trim().toLowerCase();
    if (!PROVIDER.test(id)) throw new Error("Invalid provider id");
    const limit = parseTokenLimit(raw);
    if (limit == null) throw new Error("Provider limit needs a number");
    out[id] = limit;
  }
  return out;
}

export function parseProviderLimitText(text, { allowNull = false } = {}) {
  const raw = String(text || "").trim();
  if (!raw) return allowNull ? null : {};
  const out = {};
  for (const line of raw.split(/\n+/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-z0-9][a-z0-9._-]{0,40})\s*[:= ]\s*(\d+)$/i);
    if (!match) throw new Error("Use one provider cap per line, for example: claude 100000");
    out[match[1].toLowerCase()] = Number(match[2]);
  }
  return parseProviderLimits(out, { allowNull });
}

function parseLimitAmount(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean" || typeof value === "object") {
    throw new Error("Limit amount must be a number greater than 0");
  }
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === "") throw new Error("Limit amount must be a number greater than 0");
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_LIMIT_AMOUNT) {
    throw new Error(`Limit amount must be greater than 0 and at most ${MAX_LIMIT_AMOUNT}`);
  }
  const cents = amount * 100;
  if (Math.abs(cents - Math.round(cents)) > 1e-7) {
    throw new Error("Limit amount can have at most 2 decimals");
  }
  return Math.round(cents) / 100;
}

function parseLimitTarget(scope, value) {
  if (scope === "all") return "";
  const target = typeof value === "string" ? value.trim() : "";
  if (!target) throw new Error(`Target ${scope} is required`);
  if (scope === "provider") {
    const provider = target.toLowerCase();
    if (!LIMIT_PROVIDER.test(provider)) throw new Error("Invalid provider id");
    return provider;
  }
  if (!MODEL_TARGET.test(target)) throw new Error("Invalid model id");
  return target;
}

function parseScopeList(value, kind, field) {
  const source = value === undefined || value === null ? {} : value;
  if (typeof source !== "object" || Array.isArray(source)) {
    throw new Error(`Blocked ${field} must be an object`);
  }
  const providersRaw = source.providers === undefined ? [] : source.providers;
  const modelsRaw = source.models === undefined ? [] : source.models;
  if (!Array.isArray(providersRaw)) throw new Error("Providers list must be an array");
  if (!Array.isArray(modelsRaw)) throw new Error("Models list must be an array");
  const providers = [];
  const providerSeen = new Set();
  for (const item of providersRaw) {
    if (typeof item !== "string") throw new Error("Invalid provider id");
    const id = item.trim().toLowerCase();
    if (!id) continue;
    if (!LIMIT_PROVIDER.test(id)) throw new Error("Invalid provider id");
    if (providerSeen.has(id)) continue;
    providerSeen.add(id);
    providers.push(id);
  }
  const models = [];
  const modelSeen = new Set();
  for (const item of modelsRaw) {
    if (typeof item !== "string") throw new Error("Invalid model id");
    const id = item.trim();
    if (!id) continue;
    if (!MODEL_TARGET.test(id)) throw new Error("Invalid model id");
    if (modelSeen.has(id)) continue;
    modelSeen.add(id);
    models.push(id);
  }
  return { providers, models };
}

export function parseLimits(value) {
  if (value === null || value === undefined || value === "") return emptyLimits();
  let source = value;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      throw new Error("Invalid limits");
    }
  }
  if (typeof source !== "object" || Array.isArray(source)) {
    throw new Error("Limits must be an object");
  }
  const rawRules = source.rules === undefined || source.rules === null ? [] : source.rules;
  if (!Array.isArray(rawRules)) throw new Error("Limit rules must be a list");
  if (rawRules.length > MAX_LIMIT_RULES) {
    throw new Error(`At most ${MAX_LIMIT_RULES} limit rules are allowed`);
  }
  const rules = [];
  const seen = new Set();
  for (const item of rawRules) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Limit rule must be an object");
    }
    const scope = item.scope;
    if (!LIMIT_SCOPES.includes(scope)) throw new Error("Invalid limit scope");
    const period = item.period;
    if (!LIMIT_PERIODS.includes(period)) throw new Error("Invalid limit period");
    const amount = parseLimitAmount(item.amount);
    const target = parseLimitTarget(scope, item.target);
    const key = `${scope}|${target}|${period}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push({ scope, target, amount, period });
  }
  return {
    rules,
    blocked: parseScopeList(source.blocked, "blocked", "blocked"),
    allowOnly: parseScopeList(source.allowOnly, "allowOnly", "allowed"),
  };
}
