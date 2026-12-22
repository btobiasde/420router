// Remaining balance for prepaid API-key connections.
//
// Anthropic does not expose a key's credit balance to the key itself (the
// cost endpoints need an Admin API key), so the router tracks it: the user
// enters the balance once, and the router subtracts what it billed through
// that connection since then, at list price. Shown as an estimate.

import { getAdapter } from "@/lib/db/driver.js";
import { usageSource } from "@/lib/db/repos/usageRollup.js";

const CACHE_TTL_MS = 30 * 1000;
const cache = (globalThis.__keyBudgetCache ??= new Map());

/**
 * @param {object} conn  connection with providerSpecificData.budgetUsd / budgetSince
 * @returns {Promise<null | { budgetUsd: number, spentUsd: number, remainingUsd: number, since: string, requests: number }>}
 */
export async function getKeyBudget(conn) {
  const psd = conn?.providerSpecificData || {};
  const budgetUsd = Number(psd.budgetUsd);
  const since = typeof psd.budgetSince === "string" ? psd.budgetSince : null;
  if (!conn?.id || !Number.isFinite(budgetUsd) || budgetUsd <= 0 || !since) return null;

  const key = `${conn.id}|${since}|${budgetUsd}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const db = await getAdapter();
  const usage = usageSource(db, since);
  const row = db.get(
    `SELECT COALESCE(SUM(requests), 0) AS n, COALESCE(SUM(cost), 0) AS spent FROM ${usage.sql} WHERE connectionId = ?`,
    [...usage.params, conn.id],
  );
  const spentUsd = Number(row?.spent) || 0;
  const value = {
    budgetUsd,
    spentUsd: Math.round(spentUsd * 100) / 100,
    remainingUsd: Math.round((budgetUsd - spentUsd) * 100) / 100,
    since,
    requests: Number(row?.n) || 0,
  };
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return value;
}
