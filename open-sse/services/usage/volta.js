// Daily allowance of an API Volta plan. /api/usage/token/ only reports the total since
// the key was created and ignores dates, so the use of today comes from the request log
// of the key: what each request took from the plan, in millionths of a U. Checked on
// 2027-01-01, the log adds up to exactly that total.
import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { toFiniteNumber } from "./shared.js";

const BASE_URL = "https://app.apivolta.com/api";
const MICRO = 1e6;
const DAY_SECONDS = 24 * 60 * 60;
const DAY_MS = DAY_SECONDS * 1000;
// Neither endpoint names the plan. From https://app.apivolta.com/plans: Solo has 100 U
// per day (Builder 225, Scale 450), reset at 00:00 UTC.
const PLAN_NAME = "Solo";
const DAILY_UNITS = 100;
// Both endpoints share a small limit per key or address and answer 429 for up to three minutes.
const KEEP_MS = 100 * 1000;

// API key -> last reading: { midnight, readAt, used, totalAtMidnight }
const readings = new Map();

async function read(path, apiKey, proxyOptions) {
  const response = await proxyAwareFetch(`${BASE_URL}/${path}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  }, proxyOptions);
  return { status: response.status, data: response.ok ? (await response.json().catch(() => null))?.data : null };
}

/** Use since midnight from the log, null when the log is unreadable or does not reach back that far. */
function usedInLog(log, total, midnight) {
  if (!Array.isArray(log)) return null;
  const entries = log.map((entry) => ({ at: toFiniteNumber(entry?.created_at, null), quota: toFiniteNumber(entry?.quota, null) }));
  if (entries.some(({ at, quota }) => at === null || quota === null)) return null;
  const sum = (list) => list.reduce((all, { quota }) => all + quota, 0);
  const today = entries.filter(({ at }) => at * 1000 >= midnight);
  const complete = today.length < entries.length || (total !== null && sum(entries) >= total);
  return complete ? sum(today) : null;
}

function report({ used, midnight }) {
  const units = used / MICRO;
  return {
    plan: `API Volta ${PLAN_NAME}`,
    quotas: {
      Daily: {
        used: units,
        total: DAILY_UNITS,
        remainingPercentage: Math.max(0, 100 - (units / DAILY_UNITS) * 100),
        unit: "U",
        resetAt: new Date(midnight + DAY_MS).toISOString(),
        windowSeconds: DAY_SECONDS,
      },
    },
  };
}

export async function getVoltaUsage(apiKey, proxyOptions = null) {
  const now = Date.now();
  const midnight = now - (now % DAY_MS);
  const last = readings.get(apiKey)?.midnight === midnight ? readings.get(apiKey) : null;
  if (last && now - last.readAt < KEEP_MS) return report(last);

  const [token, log] = await Promise.all([read("usage/token/", apiKey, proxyOptions), read("log/token", apiKey, proxyOptions)]);
  if (token.status === 401 || log.status === 401) return { message: "API Volta did not accept this API key." };
  const total = toFiniteNumber(token.data?.total_used, null);
  const logged = usedInLog(log.data, total, midnight);
  // A long log may be cut off. The total at midnight, known from an earlier reading, covers the rest of the day.
  const totalAtMidnight = logged !== null && total !== null ? total - logged : last?.totalAtMidnight ?? null;
  const used = logged ?? (total !== null && totalAtMidnight !== null ? total - totalAtMidnight : null);
  if (used === null) {
    if (last && (token.status === 429 || log.status === 429)) return report(last);
    const failed = [token, log].find(({ status }) => status !== 200);
    return { message: failed ? `API Volta usage API error (${failed.status}).` : "API Volta did not report the use of today." };
  }
  const reading = { midnight, readAt: now, used, totalAtMidnight };
  readings.set(apiKey, reading);
  return report(reading);
}
