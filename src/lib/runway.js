// Estimates how long the limits of an account last at the current pace.
//
// Providers report a percentage, not a pace. The router knows what it sent
// through the account: cost since the window began / used percent = worth of one
// percent, so the cost of the last hours tells when the rest is used up. Use
// outside the router is covered as long as its share stays about the same.
import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { getAdapter } from "@/lib/db/driver.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SESSION_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const BUCKET_CHARS = 16;
// The shortest time a pace can be read from, for windows and accounts that just began.
const FRESH_MS = 15 * 60 * 1000;
// The pace is measured over a fifth of the window, but at least one hour and at
// most one day: a five hour window follows the last hour, a budget the last day.
// Never from before the window began: the account may have been blocked until then.
// Checked on 2027-01-01 against three weekly limits that were reached: this was off
// by 34 to 51% (median), shorter spans by up to 300%. It stays a rough estimate.
const PACE_SHARE = 5;
const LONG_MS = DAY_MS;
// Used percentages are whole numbers. Near zero the rounding would decide the
// result, so it is read as half a percent more there.
const ROUNDED_BELOW = 3;
const ROUNDING = 0.5;

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const iso = (ms) => new Date(ms).toISOString();
const bucketOf = (ms) => `${iso(ms).slice(0, BUCKET_CHARS - 1)}0`;
const paceMs = (windowMs) => clamp(windowMs / PACE_SHARE, HOUR_MS, DAY_MS);

function monthBefore(ms) {
  const date = new Date(ms);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 1);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime();
}

function windowLength(name, windowSeconds, resetMs) {
  if (windowSeconds > 0) return windowSeconds * 1000;
  if (/month/i.test(name)) return resetMs - monthBefore(resetMs);
  if (/week|7d/i.test(name)) return WEEK_MS;
  if (/session|rolling|5h/i.test(name)) return SESSION_MS;
  return /dail|24h/i.test(name) ? DAY_MS : null;
}

/** Model family a window counts, "" for all models, null when the router cannot tell. */
function scopeOf(name) {
  if (/review/i.test(name)) return null;
  if (/spark/i.test(name)) return "spark";
  return (name.match(/^weekly\s+([a-z0-9.-]+)\s*\(/i)?.[1] || "").toLowerCase();
}

/** One limit of an account as { usedPercent, resetMs, windowMs, scope }, null without a clear window. */
export function readWindow(name, quota) {
  if (!quota || quota.unlimited || quota.emptyMessage || quota.isCreditBalance) return null;
  const resetMs = Date.parse(quota.resetAt || "");
  const scope = scopeOf(name);
  if (!Number.isFinite(resetMs) || scope === null) return null;
  const windowMs = windowLength(name, Number(quota.windowSeconds), resetMs);
  const usedPercent = quota.total > 0 ? (Number(quota.used) / quota.total) * 100 : 100 - Number(quota.remainingPercentage);
  return windowMs && Number.isFinite(usedPercent) ? { usedPercent, resetMs, windowMs, scope } : null;
}

const CLAUDE_WINDOWS = { session: "session (5h)", weekly_all: "weekly (7d)", weekly_scoped: "weekly (7d)" };

function readClaudeLimit(limit) {
  const name = CLAUDE_WINDOWS[limit?.kind];
  const window = name && readWindow(name, { used: limit.percent, total: 100, resetAt: limit.resetsAt });
  if (!window || limit.kind !== "weekly_scoped") return window || null;
  const family = String(limit.model?.name || limit.model?.id || "").toLowerCase();
  return family ? { ...window, scope: family } : null;
}

/** @param {(fromMs: number, scope: string) => number} costSince */
export function windowRunway({ usedPercent, resetMs, windowMs, scope }, costSince, { stopPercent = 100, sinceMs = 0, now = Date.now() } = {}) {
  if (resetMs <= now) return null;
  const base = { hours: null, endsAt: null, left: 0, perHour: 0, resetAt: iso(resetMs), long: windowMs >= LONG_MS, scoped: scope !== "", credit: null, basis: "router" };
  const leftPercent = stopPercent - usedPercent;
  if (leftPercent <= 0) return { ...base, state: "spent", hours: 0 };
  const startMs = resetMs - windowMs;
  const paceFrom = Math.max(now - paceMs(windowMs), Math.min(Math.max(startMs, sinceMs), now - FRESH_MS));
  const windowCost = costSince(startMs, scope);
  // Nothing of it came through the router: only the average of the window is known.
  const outside = windowCost <= 0 && usedPercent > 0;
  const perHour = outside ? usedPercent / Math.max(1, (now - startMs) / HOUR_MS) : costSince(paceFrom, scope) / ((now - paceFrom) / HOUR_MS);
  const perPercent = outside ? 1 : windowCost / (usedPercent < ROUNDED_BELOW ? usedPercent + ROUNDING : usedPercent);
  const left = leftPercent * perPercent;
  if (!(perHour > 0)) return { ...base, state: "idle", left };
  const hours = left / perHour;
  const endsMs = now + hours * HOUR_MS;
  if (endsMs >= resetMs) return { ...base, state: "lasts", left, perHour };
  return { ...base, state: "ends", hours, endsAt: iso(endsMs), left, perHour };
}

export function creditRunway(quota, costSince, { sinceMs = 0, now = Date.now() } = {}) {
  const amount = Number(quota?.total);
  const currency = quota?.currency || "USD";
  // An overflow balance is not what ends the account, its plan is.
  if (!quota?.isCreditBalance || quota.overflow || !Number.isFinite(amount)) return null;
  const reported = Number.isFinite(quota.spent24h);
  if (!reported && currency !== "USD") return null;
  const paceFrom = Math.max(now - DAY_MS, Math.min(sinceMs, now - FRESH_MS));
  const perHour = reported ? quota.spent24h / 24 : costSince(paceFrom, "") / ((now - paceFrom) / HOUR_MS);
  const base = { hours: null, endsAt: null, left: amount, perHour, resetAt: null, long: true, scoped: false, credit: { amount, currency }, basis: reported ? "provider" : "router" };
  if (amount <= 0) return { ...base, state: "spent", hours: 0 };
  if (!(perHour > 0)) return { ...base, state: "idle" };
  const hours = amount / perHour;
  return { ...base, state: "ends", hours, endsAt: iso(now + hours * HOUR_MS) };
}

// Cost of one account since any of the window starts, read once.
function costReader(db, connectionId, oldestMs) {
  const source = usageSource(db, iso(oldestMs));
  const rows = db.all(
    `SELECT bucket, model, SUM(cost) cost FROM ${source.sql} WHERE connectionId = ? AND bucket >= ? GROUP BY bucket, model`,
    [...source.params, connectionId, bucketOf(oldestMs)]
  );
  return (fromMs, scope) => {
    const from = bucketOf(fromMs);
    return rows.reduce((sum, row) => (row.bucket >= from && (!scope || String(row.model).toLowerCase().includes(scope)) ? sum + (Number(row.cost) || 0) : sum), 0);
  };
}

/** A weekly or session cap set in the router ends the account earlier than the provider does. */
function stopPercentFor(caps, windowMs, scope) {
  if (caps?.enabled !== true || caps.allowOverflow === true || scope) return 100;
  const cap = Number(windowMs >= LONG_MS ? caps.weekly : caps.session);
  return cap > 0 && cap < 100 ? cap : 100;
}

/** The usage of an account with a `runway` on every limit that can be estimated. */
export async function withRunways(connection, usage, now = Date.now()) {
  try {
    const quotas = Object.entries(usage?.quotas || {});
    const limits = connection.provider === "claude" && Array.isArray(usage?.limits) ? usage.limits : [];
    const windows = quotas.map(([name, quota]) => readWindow(name, quota));
    const limitWindows = limits.map(readClaudeLimit);
    const starts = [...windows, ...limitWindows].filter(Boolean).map((w) => Math.min(w.resetMs - w.windowMs, now - paceMs(w.windowMs)));
    if (quotas.some(([, quota]) => quota?.isCreditBalance)) starts.push(now - DAY_MS);
    if (!starts.length) return usage;
    const costSince = costReader(await getAdapter(), connection.id, Math.min(...starts));
    const sinceMs = Date.parse(connection.createdAt || "") || 0;
    const estimate = (window) => window && windowRunway(window, costSince, { stopPercent: stopPercentFor(usage.usageCaps, window.windowMs, window.scope), sinceMs, now });
    return {
      ...usage,
      quotas: Object.fromEntries(quotas.map(([name, quota], i) => [name, quota && typeof quota === "object"
        ? { ...quota, runway: quota.isCreditBalance ? creditRunway(quota, costSince, { sinceMs, now }) : estimate(windows[i]) }
        : quota])),
      ...(limits.length ? { limits: limits.map((limit, i) => ({ ...limit, runway: estimate(limitWindows[i]) })) } : {}),
    };
  } catch (error) {
    console.warn(`[Usage] runway of ${connection.provider} failed: ${error.message}`);
    return usage;
  }
}
