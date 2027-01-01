// Storage and lookup of the rules set on the Limits page.
//
// They apply to the final target of a request (provider and model), so a model is
// caught no matter whether the client, a rewrite rule or a combo asked for it,
// also a combo step with chosen accounts. A rule can end at a time and, if it was
// set until the reset, as soon as the provider starts a new window early.
import { getAdapter } from "@/lib/db/driver.js";
import { makeKv } from "@/lib/db/helpers/kvStore.js";
import { ruleId } from "@/shared/utils/limitRuleModel.js";

const kv = makeKv("limitRules");
// Two containers share the database during a deploy, so a change from the other
// one is picked up by time, a change from this one at once.
const CACHE_MS = 5000;
const MAX_HOPS = 5;

if (!global._limitRules) global._limitRules = { at: 0, rules: new Map(), loading: null };
const cache = global._limitRules;

function resetSince(db, rule) {
  return Boolean(db.get(`SELECT 1 AS hit FROM events WHERE provider = ? AND timestamp > ? AND type IN ('weekly_reset', 'weekly_reset_early') LIMIT 1`, [rule.provider, rule.createdAt]));
}

async function load(now) {
  const stored = Object.values(await kv.getAll()).filter((rule) => rule?.provider && rule?.model);
  const db = stored.some((rule) => rule.onReset) ? await getAdapter() : null;
  const rules = new Map();
  for (const rule of stored) {
    const over = (rule.until && Date.parse(rule.until) <= now) || (rule.onReset && resetSince(db, rule));
    if (over) await kv.remove(ruleId(rule.provider, rule.model));
    else rules.set(ruleId(rule.provider, rule.model), rule);
  }
  cache.rules = rules;
  cache.at = now;
}

async function current(now = Date.now()) {
  if (now - cache.at > CACHE_MS) {
    cache.loading ??= load(now).finally(() => { cache.loading = null; });
    await cache.loading;
  }
  return cache.rules;
}

export const listLimitRules = async () => [...(await current()).values()];

/**
 * The rule for a target, null without one. Never fails a request.
 * @param {string[]} applied - ids of the rules this request already followed
 */
export async function limitRuleFor(provider, model, applied = []) {
  try {
    const rule = (await current()).get(ruleId(provider, model));
    return rule && !applied.includes(ruleId(provider, model)) && !(rule.until && Date.parse(rule.until) <= Date.now()) ? rule : null;
  } catch (error) {
    console.warn(`[LimitRules] not applied: ${error.message}`);
    return null;
  }
}

/**
 * Does sending a model to `to` lead back to itself?
 * @param {(name: string) => Promise<Array<{provider: string, model: string}>>} targetsOf - every final target a name can reach
 */
export async function leadsBack(rule, targetsOf) {
  const rules = await current();
  const start = ruleId(rule.provider, rule.model);
  let names = [rule.to];
  for (let hop = 0; hop < MAX_HOPS && names.length; hop++) {
    const targets = (await Promise.all(names.map(targetsOf))).flat();
    if (targets.some((target) => ruleId(target.provider, target.model) === start)) return true;
    names = targets.map((target) => rules.get(ruleId(target.provider, target.model))?.to).filter(Boolean);
  }
  return names.length > 0;
}

export async function saveLimitRule(rule) {
  await kv.set(ruleId(rule.provider, rule.model), rule);
  cache.at = 0;
}

export async function removeLimitRule(provider, model) {
  await kv.remove(ruleId(provider, model));
  cache.at = 0;
}
