/**
 * xAI (Grok) usage handler
 *
 * OAuth / Grok CLI tokens → cli-chat-proxy.grok.com billing (same path as `grok /usage`).
 * Inference API keys (`xai-…`) cannot call that proxy or the management billing API;
 * they get a key-health check against api.x.ai instead.
 */

import { PROVIDERS } from "../../providers/index.js";
import { U, parseResetTime, toFiniteNumber, fetchWithTimeout } from "./shared.js";

const XAI_UA = PROVIDERS.xai?.headers?.["User-Agent"] || "grok-cli/9router";
const CLI_TOKEN_AUTH = "xai-grok-cli";

function usageUrls() {
  return U("xai");
}

function isXaiApiKey(token) {
  return typeof token === "string" && /^xai-/i.test(token.trim());
}

function pick(obj, ...keys) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

function amountVal(value) {
  if (value == null) return null;
  if (typeof value === "object") return amountVal(value.val);
  const n = toFiniteNumber(value, Number.NaN);
  return Number.isFinite(n) ? n : null;
}

function formatPlanName(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /^null$/i.test(trimmed)) return null;
  const superGrok = trimmed.match(/^(SuperGrok)(.*)$/i);
  if (superGrok) {
    const rest = superGrok[2]
      .replace(/_/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/\s+/g, " ")
      .trim();
    return rest ? `SuperGrok ${rest}` : "SuperGrok";
  }
  return trimmed
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

function humanizePeriodType(periodType) {
  const raw = String(periodType || "").toUpperCase();
  if (raw.includes("WEEK")) return "Weekly credits";
  if (raw.includes("MONTH")) return "Monthly credits";
  return "Credits";
}

function humanizeProduct(product) {
  const raw = String(product || "").trim();
  if (!raw) return "Product";
  return raw
    .replace(/^PRODUCT_/i, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function percentQuota(usedPercent, resetAt) {
  const used = Math.max(0, Math.min(100, usedPercent));
  const remaining = Math.max(0, 100 - used);
  return {
    used,
    total: 100,
    remaining,
    remainingPercentage: remaining,
    resetAt: resetAt || null,
    unlimited: false,
  };
}

function cliHeaders(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    "X-XAI-Token-Auth": CLI_TOKEN_AUTH,
    Accept: "application/json",
    "User-Agent": XAI_UA,
  };
}

async function fetchJson(url, headers, proxyOptions) {
  if (!url) return { ok: false, status: 0, data: null };
  const response = await fetchWithTimeout(url, { method: "GET", headers }, 15000, proxyOptions);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

function resolvePlan(billing, user, settings) {
  const settingsPlan = formatPlanName(
    pick(settings, "subscription_tier_display", "subscriptionTierDisplay", "subscription_tier", "subscriptionTier"),
  );
  const billingPlan = formatPlanName(
    pick(billing, "subscriptionTier", "subscription_tier")
    || pick(billing?.config, "subscriptionTier", "subscription_tier"),
  );
  const userPlan = formatPlanName(pick(user, "subscriptionTier", "subscription_tier", "subscription_tier_display"));
  if (settingsPlan) return settingsPlan;
  if (billingPlan) return billingPlan;
  if (userPlan) return userPlan;
  if (user?.hasGrokCodeAccess === true) return "Grok Build (free trial)";
  return "Grok Build";
}

function parseProductUsage(productUsage) {
  if (Array.isArray(productUsage)) return productUsage;
  if (productUsage && typeof productUsage === "object") {
    return Object.entries(productUsage).map(([product, value]) => {
      if (value && typeof value === "object") return { product, ...value };
      return { product, usagePercent: value };
    });
  }
  return [];
}

export function parseXaiOauthUsage(billing, user = null, settings = null) {
  const config = billing?.config && typeof billing.config === "object" ? billing.config : {};
  const resetAt = parseResetTime(
    pick(config.currentPeriod, "end")
    || pick(config.current_period, "end")
    || pick(config, "billingPeriodEnd", "billing_period_end"),
  );
  const periodType = pick(config.currentPeriod, "type", "periodType", "period_type")
    || pick(config.current_period, "type", "periodType", "period_type")
    || pick(config, "period");
  const creditsLabel = humanizePeriodType(periodType);
  const quotas = {};

  const creditUsagePercent = amountVal(pick(config, "creditUsagePercent", "credit_usage_percent"));
  const monthlyLimit = amountVal(pick(config, "monthlyLimit", "monthly_limit"));
  const usedAmount = amountVal(pick(config, "used"));
  if (Number.isFinite(creditUsagePercent)) {
    quotas[creditsLabel] = percentQuota(creditUsagePercent, resetAt);
  } else if (Number.isFinite(monthlyLimit) && monthlyLimit > 0 && Number.isFinite(usedAmount)) {
    quotas[creditsLabel] = percentQuota((usedAmount / monthlyLimit) * 100, resetAt);
  }

  for (const item of parseProductUsage(pick(config, "productUsage", "product_usage"))) {
    const percent = amountVal(pick(item, "usagePercent", "usage_percent"));
    if (!Number.isFinite(percent)) continue;
    const name = humanizeProduct(pick(item, "product", "name"));
    if (!name || quotas[name]) continue;
    quotas[name] = percentQuota(percent, resetAt);
  }

  const onDemandCap = amountVal(pick(config, "onDemandCap", "on_demand_cap"));
  const onDemandUsed = amountVal(pick(config, "onDemandUsed", "on_demand_used")) ?? 0;
  if (Number.isFinite(onDemandCap) && onDemandCap > 0) {
    quotas["Pay as you go"] = percentQuota((onDemandUsed / onDemandCap) * 100, resetAt);
  }

  const prepaid = amountVal(pick(config, "prepaidBalance", "prepaid_balance", "prepaid"));
  if (Number.isFinite(prepaid) && prepaid > 0) {
    const dollars = prepaid >= 100 ? prepaid / 100 : prepaid;
    quotas["Prepaid credits (USD)"] = {
      used: 0,
      total: dollars,
      remaining: dollars,
      remainingPercentage: 100,
      resetAt: null,
      unlimited: false,
    };
  }

  const plan = resolvePlan(billing, user, settings);
  const result = { plan, quotas };

  if (Object.keys(quotas).length === 0 && user?.hasGrokCodeAccess === true) {
    quotas["Grok Build"] = {
      used: 0,
      total: 0,
      remaining: 100,
      remainingPercentage: 100,
      resetAt: null,
      unlimited: true,
    };
  }

  if (Object.keys(quotas).length === 0) {
    result.message = "xAI connected. No Grok Build credit pool reported for this account.";
  }

  return result;
}

async function getXaiOauthUsage(accessToken, proxyOptions) {
  const urls = usageUrls();
  const headers = cliHeaders(accessToken);
  const billingUrl = urls.billingUrl;
  if (!billingUrl) {
    return { message: "xAI usage endpoint is not configured." };
  }

  let billingRes;
  try {
    billingRes = await fetchJson(billingUrl, headers, proxyOptions);
  } catch (error) {
    return { message: `xAI connected. Unable to fetch usage: ${error.message}` };
  }

  if (billingRes.status === 401 || billingRes.status === 403) {
    return { message: `xAI OAuth token expired or unauthorized (${billingRes.status}). Re-authorize the connection.` };
  }
  if (!billingRes.ok) {
    return { message: `xAI connected. Usage API temporarily unavailable (${billingRes.status}).` };
  }

  const extras = await Promise.allSettled([
    urls.userUrl ? fetchJson(urls.userUrl, headers, proxyOptions) : Promise.resolve(null),
    urls.settingsUrl ? fetchJson(urls.settingsUrl, headers, proxyOptions) : Promise.resolve(null),
  ]);
  const userRes = extras[0].status === "fulfilled" ? extras[0].value : null;
  const settingsRes = extras[1].status === "fulfilled" ? extras[1].value : null;

  return parseXaiOauthUsage(
    billingRes.data || {},
    userRes?.ok ? userRes.data : null,
    settingsRes?.ok ? settingsRes.data : null,
  );
}

async function getXaiApiKeyUsage(apiKey, proxyOptions) {
  const urls = usageUrls();
  const apiKeyUrl = urls.apiKeyUrl || "https://api.x.ai/v1/api-key";
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
    "User-Agent": XAI_UA,
  };

  let res;
  try {
    res = await fetchJson(apiKeyUrl, headers, proxyOptions);
  } catch (error) {
    return { message: `xAI API key connected. Unable to fetch key status: ${error.message}` };
  }

  if (res.status === 401 || res.status === 403) {
    return { message: `xAI API key invalid or unauthorized (${res.status}).` };
  }
  if (!res.ok) {
    return {
      plan: "xAI API",
      message: `xAI API key accepted for inference. Prepaid credits live at console.x.ai (management key + team ID required for programmatic billing). Status ${res.status}.`,
      quotas: {},
    };
  }

  const info = res.data || {};
  const keyName = typeof info.name === "string" && info.name.trim() ? info.name.trim() : "xAI API";
  const blocked = info.api_key_blocked === true || info.api_key_disabled === true || info.team_blocked === true;
  const statusNote = blocked
    ? " This key or team is blocked/disabled in the xAI console."
    : "";
  return {
    plan: keyName,
    message: `Inference API keys do not expose Grok Build or prepaid credit balances. Check credits at console.x.ai.${statusNote}`,
    quotas: {},
  };
}

export async function getXaiUsage(accessToken, apiKey, _providerSpecificData = {}, proxyOptions = null) {
  const oauthToken = typeof accessToken === "string" && accessToken.trim() && !isXaiApiKey(accessToken)
    ? accessToken.trim()
    : null;
  const key = typeof apiKey === "string" && apiKey.trim()
    ? apiKey.trim()
    : (isXaiApiKey(accessToken) ? accessToken.trim() : null);

  if (oauthToken) return getXaiOauthUsage(oauthToken, proxyOptions);
  if (key) return getXaiApiKeyUsage(key, proxyOptions);
  return { message: "No xAI credentials available. Re-authorize the connection or add an API key." };
}
