// How long a limit or a balance lasts at the current pace. The server attaches a
// `runway` to every limit it can estimate (src/lib/runway.js):
//   state    "ends" before the reset, "lasts" until it, "idle" (no use lately), "spent"
//   hours    until it is used up, endsAt the same as a time (only "ends")
//   left     what is left and perHour the pace, both in USD of router cost
//   resetAt  when the window starts over, null for a balance
//   long     a budget of a day or more, not a short rate window
//   scoped   counts for one model family only
//   credit   { amount, currency } for a balance
//   basis    "provider" when the provider reports the pace itself, else "router"

const DAY_HOURS = 24;
const DAYS_ONLY_FROM = 3 * DAY_HOURS;
const MONTHS_FROM = 90 * DAY_HOURS;
const MONTH_HOURS = 30 * DAY_HOURS;
const SOON_HOURS = 6;
const CREDIT_LOW_HOURS = 7 * DAY_HOURS;
const HOUR_MS = 60 * 60 * 1000;
const STATE_ORDER = { spent: 0, ends: 1, lasts: 2, idle: 3, unknown: 4 };

export function formatSpan(hours) {
  if (!(hours >= 0) || !Number.isFinite(hours)) return null;
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (Math.round(hours) < DAY_HOURS) return `${Math.round(hours)} h`;
  if (hours < DAYS_ONLY_FROM) {
    const whole = Math.round(hours);
    const rest = whole % DAY_HOURS;
    return `${Math.floor(whole / DAY_HOURS)} d${rest ? ` ${rest} h` : ""}`;
  }
  if (hours < MONTHS_FROM) return `${Math.round(hours / DAY_HOURS)} days`;
  return `${Math.round(hours / MONTH_HOURS)} months`;
}

/** One short sentence for a limit row, null when there is nothing to say. */
export function runwayText(runway) {
  if (!runway) return null;
  if (runway.state === "spent") return "Used up";
  if (runway.state === "idle") return "Not in use right now";
  if (runway.state === "lasts") return "Lasts until the reset";
  return runway.state === "ends" ? `About ${formatSpan(runway.hours)} left at this pace` : null;
}

/** "danger" | "warning" | "ok" | "muted" */
export function runwayTone(runway) {
  if (runway?.state === "spent") return "danger";
  if (runway?.state === "lasts") return "ok";
  if (runway?.state !== "ends") return "muted";
  if (runway.credit) return runway.hours < DAY_HOURS ? "danger" : runway.hours < CREDIT_LOW_HOURS ? "warning" : "ok";
  return runway.hours < SOON_HOURS ? "danger" : "warning";
}

/** The limit that decides how long an account lasts: the long one with the least left. */
export function bindingRunway(runways) {
  const long = (runways || []).filter((r) => r && r.long && !r.scoped);
  const rank = (r) => (r.state === "spent" ? 0 : r.left ?? Infinity);
  return long.sort((a, b) => rank(a) - rank(b))[0] || null;
}

/**
 * All accounts of a provider as one budget, because the router moves on to the
 * next account when one is used up.
 * @param {Array<{ runways: Array }>} accounts - active accounts only
 */
export function providerRunway(accounts, now = Date.now()) {
  const bound = accounts.map((account) => bindingRunway(account.runways)).filter(Boolean);
  if (!bound.length) return { state: "unknown", hours: null, endsAt: null, resetAt: null, credit: null, tracked: 0 };
  const credits = bound.filter((r) => r.credit);
  const sameCurrency = credits.length === bound.length && new Set(credits.map((r) => r.credit.currency)).size === 1;
  const credit = sameCurrency ? { amount: credits.reduce((sum, r) => sum + r.credit.amount, 0), currency: credits[0].credit.currency } : null;
  const resets = bound.map((r) => Date.parse(r.resetAt || "")).filter((at) => at > now);
  const nextReset = resets.length ? Math.min(...resets) : null;
  const base = { hours: null, endsAt: null, resetAt: nextReset ? new Date(nextReset).toISOString() : null, credit, tracked: bound.length };
  if (bound.every((r) => r.state === "spent")) return { ...base, state: "spent", hours: 0 };
  const perHour = bound.reduce((sum, r) => sum + (r.perHour || 0), 0);
  if (!(perHour > 0)) return { ...base, state: "idle" };
  const hours = bound.reduce((sum, r) => sum + (r.state === "spent" ? 0 : r.left || 0), 0) / perHour;
  const endsAt = now + hours * HOUR_MS;
  if (nextReset && endsAt >= nextReset) return { ...base, state: "lasts" };
  return { ...base, state: "ends", hours, endsAt: new Date(endsAt).toISOString() };
}

/** The same provider when a share of its use (0 to 1) goes somewhere else. */
export function runwayWithout(runway, share, now = Date.now()) {
  if (runway.state !== "ends") return runway;
  const rest = 1 - Math.min(1, Math.max(0, share));
  const hours = rest > 0 ? runway.hours / rest : Infinity;
  const endsAt = now + hours * HOUR_MS;
  if (Number.isFinite(endsAt) && !(runway.resetAt && endsAt >= Date.parse(runway.resetAt))) return { ...runway, hours, endsAt: new Date(endsAt).toISOString() };
  return { ...runway, state: runway.resetAt ? "lasts" : "idle", hours: null, endsAt: null };
}

/** Rows that end first come first. */
export const byUrgency = (a, b) => STATE_ORDER[a.runway.state] - STATE_ORDER[b.runway.state]
  || (a.runway.hours ?? Infinity) - (b.runway.hours ?? Infinity);
