// Data behind the Models page: every id the router accepts, joined with release
// metadata, prices and recent usage.

import { buildModelsList } from "@/app/api/v1/models/route.js";
import { getProviderConnections, getProviderNodes, getCombos, getCustomModels, getModelAliases, getSettings } from "@/lib/localDb";
import { getDisabledModels } from "@/lib/disabledModelsDb";
import { getUserPricing } from "@/lib/db/repos/pricingRepo.js";
import { getAdapter } from "@/lib/db/driver.js";
import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { parseModel } from "@/sse/services/model.js";
import { AI_PROVIDERS, FREE_PROVIDERS, getProviderAlias } from "@/shared/constants/providers";
import { PROVIDER_MODELS, PROVIDER_ID_TO_ALIAS } from "@/shared/constants/models";
import REGISTRY from "open-sse/providers/registry/index.js";
import { getCapabilitiesForModel } from "open-sse/providers/capabilities.js";
import { getPricingForModel } from "open-sse/providers/pricing.js";
import { readReleases, modelKey, isSpecialised } from "./releases.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_DAYS = 21;
const RELEASE_DAYS = 120;
const MAIN_AGE_DAYS = 270;
const MAIN_LIMIT = 12;
const USAGE_DAYS = 30;
const RECENT_DAYS = 7;
const RESULT_TTL_MS = 5000;
const LIST_TTL_MS = 5 * 60 * 1000;
const USAGE_TTL_MS = 60 * 1000;
export const PINNED_LIMIT = 30;
export const PINNED_ID_LENGTH = 200;

const FIRST_PARTY = new Set(["claude", "anthropic", "codex", "openai", "gemini", "xai", "deepseek", "kimi", "glm", "minimax", "mistral", "xiaomi-mimo", "cohere"]);
const REGISTRY_BY_ID = new Map(REGISTRY.map((entry) => [entry.id, entry]));
const RESERVED = new Set(REGISTRY.flatMap((entry) => [entry.id, entry.alias, ...(entry.aliases || [])]).filter(Boolean));
const NODE_TYPES = ["openai-compatible", "anthropic-compatible", "custom-embedding"];

let listCache = null;
let resultCache = null;
let usageCache = null;

export function resetOverviewCache() {
  listCache = null;
  resultCache = null;
  usageCache = null;
}

// buildModelsList may ask upstreams for their live catalog, so it is only
// rebuilt when something that shapes the list changed, or after a while. An
// expired list is still served while its successor loads.
async function routerList(signature) {
  const current = listCache?.signature === signature ? listCache : null;
  if (current && (Date.now() - current.at <= LIST_TTL_MS || current.refreshing)) return current.promise;
  const entry = { signature, at: Date.now(), promise: buildModelsList(["llm"]) };
  if (current) {
    current.refreshing = true;
    entry.promise.then(() => { listCache = entry; }, () => { current.refreshing = false; });
    return current.promise;
  }
  entry.promise.catch(() => { if (listCache === entry) listCache = null; });
  listCache = entry;
  return entry.promise;
}

async function cachedUsage() {
  if (!usageCache || Date.now() - usageCache.at > USAGE_TTL_MS) usageCache = { at: Date.now(), value: await loadUsage() };
  return usageCache.value;
}

async function loadUsage() {
  const db = await getAdapter();
  const source = usageSource(db, new Date(Date.now() - USAGE_DAYS * DAY_MS).toISOString());
  const recent = new Date(Date.now() - RECENT_DAYS * DAY_MS).toISOString();
  const rows = db.all(
    `SELECT provider, model, requestedModel, SUM(CASE WHEN lastAt >= ? THEN requests ELSE 0 END) AS requests7d, MAX(lastAt) AS lastUsed
       FROM ${source.sql} WHERE model != '' GROUP BY provider, model, requestedModel`,
    [recent, ...source.params]
  );
  const models = new Map();
  const requested = new Map();
  const add = (map, key, row) => {
    const hit = map.get(key) || { requests7d: 0, lastUsed: null };
    hit.requests7d += Number(row.requests7d) || 0;
    if (row.lastUsed && (!hit.lastUsed || row.lastUsed > hit.lastUsed)) hit.lastUsed = row.lastUsed;
    map.set(key, hit);
  };
  for (const row of rows) {
    add(models, `${row.provider}|${row.model}`, row);
    if (row.requestedModel) add(requested, row.requestedModel, row);
  }
  return { models, requested };
}

const daysOld = (date, now) => (date ? (now - Date.parse(date)) / DAY_MS : Infinity);

async function collect() {
  const [allConnections, nodes, combos, customModels, aliases, disabled, userPricing, usage] = await Promise.all([
    getProviderConnections(), getProviderNodes(), getCombos(), getCustomModels(), getModelAliases(), getDisabledModels(), getUserPricing(), cachedUsage(),
  ]);
  const releases = readReleases();
  const meta = releases?.models || {};
  const now = Date.now();

  const connections = allConnections.filter((c) => c.isActive !== false);
  const active = new Map();
  for (const conn of connections) if (!active.has(conn.provider)) active.set(conn.provider, conn);
  for (const [id, provider] of Object.entries(FREE_PROVIDERS)) {
    if (provider?.noAuth && !active.has(id)) active.set(id, { provider: id });
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const nodeByPrefix = new Map();
  for (const type of NODE_TYPES) {
    for (const node of nodes) {
      if (node.type === type && node.prefix && !nodeByPrefix.has(node.prefix)) nodeByPrefix.set(node.prefix, node.id);
    }
  }

  const outputPrefix = (providerId) =>
    String(active.get(providerId)?.providerSpecificData?.prefix || getProviderAlias(providerId) || PROVIDER_ID_TO_ALIAS[providerId] || providerId).trim();
  const providerByPrefix = new Map([...active.keys()].map((id) => [outputPrefix(id), id]));

  // Mirrors the prefix resolution of getModelInfo, so a copied id always lands
  // on the provider it is listed under.
  const resolvePrefix = (prefix) =>
    (!RESERVED.has(prefix) && nodeByPrefix.get(prefix)) || parseModel(`${prefix}/x`).provider;
  const routablePrefix = (providerId, preferred) =>
    [preferred, nodeById.get(providerId)?.prefix, REGISTRY_BY_ID.get(providerId)?.alias, providerId]
      .find((prefix) => prefix && resolvePrefix(prefix) === providerId);

  const customNames = new Map(customModels.filter((m) => m.name && m.name !== m.id).map((m) => [`${m.providerAlias}|${m.id}`, m.name]));
  const providerName = (id) => nodeById.get(id)?.name || AI_PROVIDERS[id]?.name || id;
  const comboNames = new Set(combos.map((c) => c.name));

  const entries = new Map();
  const addModel = (providerId, preferred, model, { context, output, caps }) => {
    const prefix = routablePrefix(providerId, preferred);
    if (!prefix) return;
    const id = `${prefix}/${model}`;
    if (entries.has(id)) return;
    const info = meta[modelKey(model)];
    const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
    const registryName = (PROVIDER_MODELS[staticAlias] || []).find((m) => m.id === model)?.name;
    const price = userPricing[providerId]?.[model] || getPricingForModel(providerId, model);
    const used = usage.models.get(`${providerId}|${model}`);
    entries.set(id, {
      id,
      model,
      name: customNames.get(`${providerId}|${model}`) || customNames.get(`${preferred}|${model}`) || registryName || info?.name || model,
      provider: providerId,
      providerName: providerName(providerId),
      kind: "model",
      connected: active.has(providerId),
      releaseDate: info?.date || null,
      isNew: daysOld(info?.date, now) <= NEW_DAYS,
      context: context || null,
      output: output || null,
      vision: Boolean(caps?.vision),
      reasoning: Boolean(caps?.reasoning),
      price: price ? { input: price.input ?? null, output: price.output ?? null, cached: price.cached ?? null } : null,
      requests7d: used?.requests7d || 0,
      lastUsed: used?.lastUsed || null,
      family: info?.family || null,
    });
  };

  const signature = JSON.stringify([
    [...active.values()].map((c) => [c.provider, c.providerSpecificData?.prefix, c.providerSpecificData?.enabledModels]),
    combos.map((c) => [c.name, c.kind, c.models]), customModels, aliases, disabled,
  ]);
  for (const row of await routerList(signature)) {
    if (row.owned_by === "combo" && comboNames.has(row.id)) {
      const combo = combos.find((c) => c.name === row.id);
      const used = usage.requested.get(row.id);
      entries.set(row.id, {
        id: row.id,
        model: row.id,
        name: row.id,
        provider: "combo",
        providerName: "Combo",
        kind: "combo",
        connected: combo.models.some((seat) => comboNames.has(seat) || active.has(resolvePrefix(seat.split("/")[0]))),
        releaseDate: null,
        isNew: false,
        context: row.context_length || null,
        output: row.max_completion_tokens || null,
        vision: Boolean(row.capabilities?.vision),
        reasoning: Boolean(row.capabilities?.reasoning),
        price: null,
        requests7d: used?.requests7d || 0,
        lastUsed: used?.lastUsed || null,
        family: null,
      });
      continue;
    }
    const slash = row.id.indexOf("/");
    if (slash <= 0) continue;
    const prefix = row.id.slice(0, slash);
    const providerId = providerByPrefix.get(prefix) || resolvePrefix(prefix);
    if (!providerId) continue;
    addModel(providerId, prefix, row.id.slice(slash + 1), { context: row.context_length, output: row.max_completion_tokens, caps: row.capabilities });
  }

  for (const [providerId, provider] of Object.entries(AI_PROVIDERS)) {
    if (active.has(providerId) || provider.hidden) continue;
    const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
    const off = new Set([staticAlias, providerId, outputPrefix(providerId)].flatMap((key) => disabled[key] || []));
    for (const model of PROVIDER_MODELS[staticAlias] || []) {
      if ((model.kind || model.type || "llm") !== "llm" || off.has(model.id)) continue;
      const caps = getCapabilitiesForModel(providerId, model.id);
      addModel(providerId, outputPrefix(providerId), model.id, { context: caps.contextWindow, output: caps.maxOutput, caps });
    }
  }

  const list = [...entries.values()];
  return { entries: list, releases: buildReleaseRows(meta, list, now), syncedAt: releases?.syncedAt || null };
}

export function buildReleaseRows(meta, entries, now = Date.now()) {
  const byKey = new Map();
  for (const entry of entries) {
    if (entry.kind !== "model") continue;
    const key = modelKey(entry.model);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ id: entry.id, provider: entry.provider, providerName: entry.providerName, connected: entry.connected });
  }
  // Gateways file some models under another id (deepseek-flash against
  // deepseek-v4.1-flash); an identical upstream name marks the same model.
  const keysByName = new Map();
  for (const [key, info] of Object.entries(meta)) {
    const name = info.name.toLowerCase();
    if (!keysByName.has(name)) keysByName.set(name, []);
    keysByName.get(name).push(key);
  }
  const rank = (hit) => (hit.connected ? 0 : 2) + (FIRST_PARTY.has(hit.provider) ? 0 : 1);
  const seenNames = new Set();
  return Object.entries(meta)
    .filter(([, info]) => {
      const name = info.name.toLowerCase();
      if (!info.maker || daysOld(info.date, now) > RELEASE_DAYS || seenNames.has(name)) return false;
      seenNames.add(name);
      return true;
    })
    .map(([key, info]) => ({
      name: info.name,
      maker: info.maker,
      releaseDate: info.date,
      family: info.family || null,
      context: info.context || null,
      output: info.output || null,
      vision: Boolean(info.vision),
      reasoning: Boolean(info.reasoning),
      isNew: daysOld(info.date, now) <= NEW_DAYS,
      available: keysByName.get(info.name.toLowerCase()).filter((other) => isSpecialised(other) === isSpecialised(key)).flatMap((key) => byKey.get(key) || []).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate) || a.maker.localeCompare(b.maker) || a.name.localeCompare(b.name));
}

const byUsage = (a, b) => b.requests7d - a.requests7d
  || String(b.releaseDate || "").localeCompare(String(a.releaseDate || ""))
  || a.id.localeCompare(b.id);

// Makers keep retired ids alive as aliases with a fresh date (deepseek-v4-flash
// next to v4.1), so the version in the id decides before the date.
export function versionOf(model) {
  const match = /(?:^|-|[a-z])(\d{1,2})(?:-(\d{1,2}))?(?=-|$)/.exec(modelKey(model));
  return match ? Number(match[1]) * 100 + Number(match[2] || 0) : 0;
}

export function isNewer(entry, hit) {
  const version = versionOf(entry.model) - versionOf(hit.model);
  if (version) return version > 0;
  if (entry.releaseDate !== hit.releaseDate) return entry.releaseDate > hit.releaseDate;
  return byUsage(entry, hit) < 0;
}

export function autoMain(entries, now = Date.now()) {
  const newest = new Map();
  for (const entry of entries) {
    if (entry.kind !== "model" || !entry.connected || !entry.family || isSpecialised(entry.model)) continue;
    if (daysOld(entry.releaseDate, now) > MAIN_AGE_DAYS) continue;
    const key = `${entry.provider}|${entry.family}`;
    const hit = newest.get(key);
    if (!hit || isNewer(entry, hit)) newest.set(key, entry);
  }
  const picked = [...newest.values(), ...entries.filter((e) => e.kind === "combo" && e.requests7d > 0)];
  // Without release data there are no families: show what is actually in use.
  if (!entries.some((e) => e.releaseDate)) picked.push(...entries.filter((e) => e.kind === "model" && e.connected && e.requests7d > 0));
  return picked.sort(byUsage).slice(0, MAIN_LIMIT);
}

export function cleanPinned(value) {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id) => typeof id === "string").map((id) => id.trim()).filter((id) => id && id.length <= PINNED_ID_LENGTH);
  return [...new Set(ids)].slice(0, PINNED_LIMIT);
}

async function collected() {
  const stamp = readReleases()?.syncedAt || 0;
  if (!resultCache || resultCache.stamp !== stamp || Date.now() - resultCache.at > RESULT_TTL_MS) {
    const entry = { stamp, at: Date.now(), promise: collect() };
    entry.promise.catch(() => { if (resultCache === entry) resultCache = null; });
    resultCache = entry;
  }
  return resultCache.promise;
}

export async function findUnavailable(ids) {
  const { entries } = await collected();
  const known = new Set(entries.filter((e) => e.connected).map((e) => e.id));
  return ids.filter((id) => !known.has(id));
}

export async function getModelsOverview({ all = false } = {}) {
  const [{ entries, releases, syncedAt }, settings] = await Promise.all([collected(), getSettings()]);
  const pinned = cleanPinned(settings.pinnedModels);
  const pinnedSet = new Set(pinned);
  const view = ({ family, ...entry }) => ({ ...entry, pinned: pinnedSet.has(entry.id) });
  const byId = new Map(entries.map((e) => [e.id, e]));
  const main = pinned.length
    ? pinned.map((id) => {
      const entry = byId.get(id);
      if (!entry) return { id, name: id, kind: "model", pinned: true, unavailable: true };
      return { ...view(entry), unavailable: !entry.connected };
    })
    : autoMain(entries).map(view);
  return {
    main,
    mainSource: pinned.length ? "pinned" : "auto",
    releases,
    models: entries.filter((e) => all || e.connected).map(view),
    catalogSyncedAt: syncedAt,
  };
}

export async function getRoutableEntries() { return (await collected()).entries; }
