// Plan allowance of a DeepRelay account, the numbers of its billing page:
// GET /v1/billing/subscription and /v1/billing/balance, both need `billing:read`.
// Tokens are weighted by the usage factor of each model and include cached input.
// Past a cap calls continue at pay-as-you-go rates while the balance lasts.
import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { parseResetTime, toFiniteNumber } from "./shared.js";

const BASE_URL = "https://api.deeprelay.ai/v1/billing";
const MILLION = 1e6;
const MICRO_CENTS_PER_DOLLAR = 1e8;
const CENTS = 100;

async function read(path, apiKey, proxyOptions) {
  const response = await proxyAwareFetch(`${BASE_URL}/${path}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  }, proxyOptions);
  return { status: response.status, data: response.ok ? await response.json().catch(() => null) : null };
}

/**
 * When an exhausted plan is free again (ms), from the 429 DeepRelay sends while
 * the balance cannot pay for more. null for other errors, and for a request that
 * is only too large for the rest: a smaller one still fits.
 */
export function deepRelayPlanResetMs(response, bodyText) {
  if (response.status !== 429) return null;
  let error;
  try {
    error = JSON.parse(bodyText)?.error;
  } catch {
    return null;
  }
  if (error?.code !== "subscription_quota_exhausted" || String(error.param || "").endsWith("_overshoot")) return null;
  return Date.parse(error.quota_frees_at || response.headers?.get?.("x-deeprelay-quota-reset") || "") || null;
}

const seconds = (from, to) => Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000) || undefined;

function planQuotas({ quota, usage }) {
  const week = { resetAt: parseResetTime(usage.week_resets_at), windowSeconds: seconds(usage.week_start, usage.week_resets_at) };
  const month = { resetAt: parseResetTime(usage.period_end), windowSeconds: seconds(usage.period_start, usage.period_end) };
  const rows = [
    ["Weekly input", usage.weekly_weighted_input_tokens, quota.weekly_input_tokens, MILLION, "M tokens", week],
    ["Weekly output", usage.weekly_weighted_output_tokens, quota.weekly_output_tokens, MILLION, "M tokens", week],
    ["Monthly input", usage.weighted_input_tokens, quota.input_tokens_monthly, MILLION, "M tokens", month],
    ["Monthly output", usage.weighted_output_tokens, quota.output_tokens_monthly, MILLION, "M tokens", month],
    ["Usage backstop", usage.cost_micro_cents, quota.max_usage_micro_cents, MICRO_CENTS_PER_DOLLAR, "USD", month],
    // Searches have no relation to what the router sends, so there is no window to estimate.
    ["Web searches", usage.searches, quota.searches_monthly, 1, "", { resetAt: month.resetAt }],
  ];
  // A total of 0 means that this cap is not configured.
  return Object.fromEntries(rows.filter(([, , total]) => toFiniteNumber(total) > 0).map(([name, used, total, scale, unit, window]) => {
    const share = toFiniteNumber(used) / toFiniteNumber(total);
    return [name, { used: toFiniteNumber(used) / scale, total: toFiniteNumber(total) / scale, remainingPercentage: Math.max(0, 100 - share * 100), ...(unit ? { unit } : {}), ...window }];
  }));
}

export async function getDeepRelayUsage(apiKey, proxyOptions = null) {
  const [subscription, balance] = await Promise.all([read("subscription", apiKey, proxyOptions), read("balance", apiKey, proxyOptions)]);
  if (subscription.status === 401) return { message: "DeepRelay did not accept this API key." };
  if (subscription.status === 403) return { message: "This DeepRelay key cannot read billing data. Use a key with the billing:read scope." };
  if (!subscription.data) return { message: `DeepRelay billing API error (${subscription.status}).` };

  const { subscribed, plan, usage } = subscription.data;
  const credit = toFiniteNumber(balance.data?.balance_cents, null);
  const quotas = subscribed && usage ? planQuotas(subscription.data) : {};
  // With a plan the balance only pays for what goes beyond it.
  if (credit !== null && (credit > 0 || !subscribed)) {
    quotas.balance = { name: "Balance", used: 0, total: Math.max(0, credit) / CENTS, remainingPercentage: credit > 0 ? 100 : 0, resetAt: null, isCreditBalance: true, currency: "USD", ...(subscribed ? { overflow: true } : {}) };
  }
  return {
    ...(subscribed ? { plan: `DeepRelay ${plan?.name || ""}`.trim() } : {}),
    ...(subscribed && !usage ? { message: "DeepRelay could not read the plan usage right now." } : {}),
    quotas,
  };
}
