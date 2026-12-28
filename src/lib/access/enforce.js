import { parseModel } from "open-sse/services/model.js";
import { getApiKeyBySecret } from "../db/repos/apiKeysRepo.js";
import { getProviderNodes } from "../db/repos/nodesRepo.js";
import {
  getUserById,
  listKeySecretsForUser,
  sumCostForKeys,
  spendBreakdownForKeys,
} from "../db/repos/usersRepo.js";
import {
  emptyLimits,
  normalizeLimits,
  windowStartIso,
  windowEndIso,
  ruleUsageKey,
  ruleAppliesToRequest,
  restrictionDenial,
  denialForLimits,
  roundUsd,
  USAGE_CACHE_TTL_MS,
} from "./limits.js";

// Usage sums are cached per (user, window start, scope, target) so the hot
// /v1 path does not run a SUM over usageHistory on every request.
const usageCache = new Map();

export function clearAccessUsageCache() {
  usageCache.clear();
}

function cacheRead(key, nowMs) {
  const entry = usageCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    usageCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheWrite(key, value, nowMs) {
  if (usageCache.size > 5000) usageCache.clear();
  usageCache.set(key, { value, expiresAt: nowMs + USAGE_CACHE_TTL_MS });
}

// Model targets may be router ids as shown on the Models page. Resolves their
// prefix (built-in alias or the prefix of a custom provider).
async function targetRoutes(limits) {
  const targets = [
    ...limits.rules.filter((rule) => rule.scope === "model").map((rule) => rule.target),
    ...limits.blocked.models,
    ...limits.allowOnly.models,
  ].filter((target) => target.includes("/"));
  const routes = new Map();
  if (!targets.length) return routes;
  const nodes = await getProviderNodes();
  for (const target of targets) {
    const { provider, model, providerAlias } = parseModel(target);
    const node = provider === providerAlias ? nodes.find((n) => n.prefix === providerAlias) : null;
    routes.set(target, { provider: node?.id || provider, model });
  }
  return routes;
}

async function usageFor({ userId, keys, period, scope, target, routes, nowDate, nowMs }) {
  if (!keys?.length) return 0;
  const since = windowStartIso(period, nowDate);
  const cacheKey = `${userId}|${since}|${scope}|${target || ""}`;
  const cached = cacheRead(cacheKey, nowMs);
  if (cached != null) return cached;
  const filter = scope === "provider"
    ? { provider: target }
    : scope === "model"
      ? { model: target, ...(routes?.has(target) ? { route: routes.get(target) } : {}) }
      : {};
  const value = await sumCostForKeys(keys, since, filter);
  cacheWrite(cacheKey, value, nowMs);
  return value;
}

function toDate(now) {
  if (now instanceof Date) return now;
  if (now != null && Number.isFinite(Number(now))) return new Date(Number(now));
  return new Date();
}

export async function accessDenialForRecord(record, options = {}) {
  if (!record?.ownerUserId) return null;
  const user = await getUserById(record.ownerUserId);
  if (!user || !user.isActive) return { status: 403, message: "Account disabled" };
  if (user.role === "admin") return null;

  const { provider, model } = options;
  const nowDate = toDate(options.now);
  const nowMs = nowDate.getTime();
  const limits = normalizeLimits(user.limits);
  const routes = await targetRoutes(limits);

  if (provider || model) {
    const restriction = restrictionDenial(limits, { provider, model, routes });
    if (restriction) return restriction;
  }

  const applicable = limits.rules.filter((rule) => ruleAppliesToRequest(rule, { provider, model, routes }));
  if (!applicable.length) return null;

  const keys = await listKeySecretsForUser(user.id);
  const unique = new Map();
  for (const rule of applicable) {
    const key = ruleUsageKey(rule);
    if (!unique.has(key)) unique.set(key, rule);
  }
  const usedMap = new Map();
  await Promise.all(
    [...unique.entries()].map(async ([key, rule]) => {
      const used = await usageFor({
        userId: user.id,
        keys,
        period: rule.period,
        scope: rule.scope,
        target: rule.target,
        routes,
        nowDate,
        nowMs,
      });
      usedMap.set(key, used);
    })
  );

  return denialForLimits({
    limits,
    provider,
    model,
    routes,
    usedForKey: (rule) => usedMap.get(ruleUsageKey(rule)) || 0,
    now: nowDate,
  });
}

// The account's blocked and allow-only lists for one key, without spend rules.
// Resolves to ({ provider, model }) => denial | null.
export async function accountRestrictionForRecord(record) {
  if (!record?.ownerUserId) return () => null;
  const user = await getUserById(record.ownerUserId);
  if (!user || !user.isActive) return () => ({ status: 403, message: "Account disabled" });
  if (user.role === "admin") return () => null;
  const limits = normalizeLimits(user.limits);
  const routes = await targetRoutes(limits);
  return ({ provider, model }) => restrictionDenial(limits, { provider, model, routes });
}

export async function accessDenialForSecret(apiKey, options = {}) {
  if (!apiKey) return null;
  const record = await getApiKeyBySecret(apiKey);
  if (!record || !record.isActive) return null;
  return accessDenialForRecord(record, options);
}

export async function usageSnapshotForUser(user, options = {}) {
  if (!user || user.role === "admin") {
    const limits = emptyLimits();
    return {
      limits,
      rules: [],
      blocked: limits.blocked,
      allowOnly: limits.allowOnly,
      spend: { today: 0, week: 0, month: 0 },
      byProvider: [],
      byModel: [],
    };
  }

  const nowDate = toDate(options.now);
  const nowMs = nowDate.getTime();
  const limits = normalizeLimits(user.limits);
  const routes = await targetRoutes(limits);
  const keys = await listKeySecretsForUser(user.id);

  const [today, week, month] = await Promise.all(
    ["day", "week", "month"].map((period) =>
      usageFor({
        userId: user.id,
        keys,
        period,
        scope: "all",
        target: "",
        nowDate,
        nowMs,
      })
    )
  );

  const unique = new Map();
  for (const rule of limits.rules) {
    const key = ruleUsageKey(rule);
    if (!unique.has(key)) unique.set(key, rule);
  }
  const usedMap = new Map();
  await Promise.all(
    [...unique.entries()].map(async ([key, rule]) => {
      const used = await usageFor({
        userId: user.id,
        keys,
        period: rule.period,
        scope: rule.scope,
        target: rule.target,
        routes,
        nowDate,
        nowMs,
      });
      usedMap.set(key, used);
    })
  );

  const rules = limits.rules.map((rule) => {
    const used = usedMap.get(ruleUsageKey(rule)) || 0;
    const amount = rule.amount;
    return {
      ...rule,
      used: roundUsd(used),
      remaining: roundUsd(Math.max(0, amount - used)),
      pct: amount > 0 ? Math.min(100, Math.round((used / amount) * 100)) : 0,
      resetsAt: windowEndIso(rule.period, nowDate),
    };
  });

  const breakdown = keys.length
    ? await spendBreakdownForKeys(keys, windowStartIso("month", nowDate))
    : { byProvider: [], byModel: [] };

  return {
    limits,
    rules,
    blocked: limits.blocked,
    allowOnly: limits.allowOnly,
    spend: {
      today: roundUsd(today),
      week: roundUsd(week),
      month: roundUsd(month),
    },
    byProvider: breakdown.byProvider.map((row) => ({
      provider: row.provider,
      cost: roundUsd(row.cost),
    })),
    byModel: breakdown.byModel.map((row) => ({
      provider: row.provider,
      model: row.model,
      cost: roundUsd(row.cost),
    })),
  };
}
