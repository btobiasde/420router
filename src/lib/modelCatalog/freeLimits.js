// How much of the free allowance is left, per source of the Free models page.
//
//   openrouter   daily requests per account, read from its key endpoint
//   opencode     publishes no number; a refusal newer than the last answer means "reached"
//   opencode-go  free models do not draw on the plan allowance

import { getAdapter } from "@/lib/db/driver.js";
import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { flushRequestErrors } from "@/lib/db/repos/requestErrorsRepo.js";
import { getProviderConnections } from "@/lib/localDb";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { proxyAwareFetch } from "open-sse/utils/proxyFetch.js";

const KEY_URL = "https://openrouter.ai/api/v1/key";
const PER_MINUTE = 20;
const FETCH_TIMEOUT_MS = 8000;
const PARALLEL = 4;
const TTL_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SOURCES = ["openrouter", "opencode", "opencode-go"];

if (!global._freeLimits) global._freeLimits = { at: 0, promise: null };
const cache = global._freeLimits;

export function resetFreeLimits() {
  Object.assign(cache, { at: 0, promise: null });
}

const count = (value) => (Number.isFinite(Number(value)) && value !== null ? Math.max(0, Number(value)) : null);

async function readKey(connection) {
  const name = connection.name || connection.email || connection.id.slice(0, 8);
  try {
    const proxy = await resolveConnectionProxyConfig(connection.providerSpecificData);
    const response = await proxyAwareFetch(KEY_URL, {
      headers: { Authorization: `Bearer ${connection.apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }, {
      connectionProxyEnabled: proxy.connectionProxyEnabled === true,
      connectionProxyUrl: proxy.connectionProxyUrl || "",
      connectionNoProxy: proxy.connectionNoProxy || "",
      vercelRelayUrl: proxy.vercelRelayUrl || "",
      strictProxy: proxy.strictProxy === true,
    });
    if (!response.ok) return { name, error: response.status === 401 ? "Key refused" : "Not available" };
    const data = (await response.json())?.data;
    const free = data?.free_model_daily_requests;
    const limit = count(free?.limit);
    if (limit === null) return { name, error: "Not available" };
    const used = count(free.used) ?? 0;
    return { name, owner: data.creator_user_id || null, limit, used, remaining: count(free.remaining) ?? Math.max(0, limit - used) };
  } catch {
    return { name, error: "Not available" };
  }
}

async function mapLimited(items, run) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await run(items[index]);
    }
  }));
  return out;
}

/** Two keys of one OpenRouter account share its allowance and count once. */
export function mergeAccounts(reads) {
  const byOwner = new Map();
  const accounts = [];
  for (const { owner, ...read } of reads) {
    const known = owner && byOwner.get(owner);
    if (known) {
      known.name += `, ${read.name}`;
      continue;
    }
    accounts.push(read);
    if (owner) byOwner.set(owner, read);
  }
  return accounts;
}

async function readOpenRouter(now) {
  const connections = (await getProviderConnections({ provider: "openrouter", isActive: true })).filter((c) => c.apiKey);
  if (!connections.length) return null;
  const accounts = mergeAccounts(await mapLimited(connections, readKey));
  const known = accounts.filter((account) => !account.error);
  const sum = (key) => known.reduce((total, account) => total + account[key], 0);
  return {
    kind: "daily",
    known: known.length > 0,
    limit: sum("limit"),
    used: sum("used"),
    remaining: sum("remaining"),
    perMinute: PER_MINUTE,
    resetsAt: new Date((Math.floor(now / DAY_MS) + 1) * DAY_MS).toISOString(),
    accounts: accounts.sort((a, b) => Number(Boolean(a.error)) - Number(Boolean(b.error)) || (a.remaining ?? 0) - (b.remaining ?? 0) || a.name.localeCompare(b.name)),
  };
}

async function readUsage(now) {
  const db = await getAdapter();
  const today = new Date(Math.floor(now / DAY_MS) * DAY_MS).toISOString();
  const marks = SOURCES.map(() => "?").join(", ");
  const source = usageSource(db, today);
  const requests = {};
  for (const row of db.all(`SELECT provider, model, SUM(requests) AS n FROM ${source.sql} WHERE provider IN (${marks}) GROUP BY provider, model`, [...source.params, ...SOURCES])) {
    requests[`${row.provider}|${row.model}`] = Number(row.n) || 0;
  }
  return requests;
}

/** Models OpenCode refused after they last answered. */
async function readRefusals(now) {
  await flushRequestErrors().catch(() => {});
  const db = await getAdapter();
  const since = new Date(now - DAY_MS).toISOString();
  const refused = db.all(
    `SELECT model, MAX(timestamp) AS at FROM requestErrors
      WHERE provider = 'opencode' AND status = 429 AND message LIKE '%usage limit%' AND timestamp >= ? GROUP BY model`, [since]);
  const out = {};
  for (const { model, at } of refused) {
    const answered = db.get(`SELECT 1 AS ok FROM usageHistory WHERE provider = 'opencode' AND model = ? AND timestamp > ? LIMIT 1`, [model, at]);
    if (!answered) out[model] = at;
  }
  return out;
}

async function load(now) {
  const [openrouter, requests, refusedAt] = await Promise.all([readOpenRouter(now), readUsage(now), readRefusals(now)]);
  return {
    sources: { ...(openrouter ? { openrouter } : {}), opencode: { kind: "unknown", refusedAt }, "opencode-go": { kind: "plan" } },
    requestsToday: requests,
    readAt: new Date(now).toISOString(),
  };
}

export function getFreeLimits({ force = false } = {}) {
  const now = Date.now();
  if (force || !cache.promise || now - cache.at > TTL_MS) {
    cache.at = now;
    const promise = load(now);
    cache.promise = promise;
    promise.catch(() => { if (cache.promise === promise) resetFreeLimits(); });
  }
  return cache.promise;
}
