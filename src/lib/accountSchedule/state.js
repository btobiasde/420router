// Usage hours of an account together with what the router knows about its
// weekly usage. Runs on every account selection: no database, no network.

import { getLiveClaudeUtilization } from "open-sse/services/usageCaps.js";
import { describeSchedule, evaluateSchedule } from "@/shared/services/accountSchedule.js";

// Providers whose usage endpoint reports one weekly limit for the whole account.
export const RESERVE_PROVIDERS = new Set([
  "claude", "codex", "opencode-go", "kimi", "glm", "glm-cn", "clinepass", "commandcode", "xai", "grok-cli",
]);
const ACCOUNT_WEEKLY_QUOTA = /^weekly(?: \(7d\)| credits| supergrok)?$/i;

// connectionId -> { utilization, resetsAtMs, at } and connectionId -> ms
const store = (globalThis.__weeklyUsageReadings ??= { readings: new Map(), failedAt: new Map() });

export function weeklyFromQuotas(quotas, nowMs = Date.now()) {
  const entry = Object.entries(quotas || {}).find(([name]) => ACCOUNT_WEEKLY_QUOTA.test(name.trim()));
  if (!entry) return null;
  const quota = entry[1];
  const used = Number(quota?.used);
  const total = Number(quota?.total);
  const left = quota?.remainingPercentage;
  const utilization = typeof left === "number" && Number.isFinite(left) ? 100 - left : total > 0 ? (used / total) * 100 : NaN;
  if (!Number.isFinite(utilization)) return null;
  const resetsAtMs = quota.resetAt ? new Date(quota.resetAt).getTime() : NaN;
  return { utilization: Math.min(100, Math.max(0, utilization)), resetsAtMs: Number.isFinite(resetsAtMs) ? resetsAtMs : null, at: nowMs };
}

export function saveWeeklyReading(connectionId, reading, nowMs = Date.now()) {
  if (reading) {
    store.readings.set(connectionId, reading);
    store.failedAt.delete(connectionId);
  } else {
    store.failedAt.set(connectionId, nowMs);
  }
}

/** Newest known weekly usage: polled, or from Claude's response headers. */
export function getWeeklyReading(connectionId) {
  const polled = store.readings.get(connectionId) || null;
  const live = getLiveClaudeUtilization(connectionId);
  if (!live?.weekly || (polled && polled.at >= live.updatedAt)) return polled;
  return { ...live.weekly, at: live.updatedAt };
}

export function getScheduleState(connection, nowMs = Date.now()) {
  const schedule = connection?.usageSchedule;
  if (schedule?.enabled !== true) return null;
  const state = evaluateSchedule(schedule, {
    reading: schedule.reserve?.enabled ? getWeeklyReading(connection.id) : null,
    readingFailedAt: store.failedAt.get(connection.id) || null,
    nowMs,
  });
  return { ...state, label: describeSchedule(state, schedule.timezone, nowMs) };
}

const toIso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** The two schedule fields of a connection in API responses. */
export function scheduleFields(connection) {
  const state = getScheduleState(connection);
  return {
    usageSchedule: connection.usageSchedule || null,
    scheduleState: state && {
      open: state.open, reason: state.reason, label: state.label,
      opensAt: toIso(state.opensAtMs), closesAt: toIso(state.closesAtMs), resetsAt: toIso(state.resetsAtMs),
      reservePercent: state.reservePercent, usedPercent: state.usedPercent,
    },
  };
}

/** Selection result when accounts exist but none is within its usage hours. */
export function scheduleBlock(offHours) {
  if (!offHours.length) return null;
  const first = offHours.reduce((a, b) => (b.schedule.opensAtMs < a.schedule.opensAtMs ? b : a));
  const { timezone } = first.connection.usageSchedule;
  const provider = first.connection.providerSpecificData?.nodeName || first.connection.provider;
  return {
    allRateLimited: true,
    offHours: true,
    retryAfter: toIso(first.schedule.opensAtMs),
    retryAfterHuman: first.schedule.label,
    lastError: `No ${provider} account is within its allowed usage hours. ${first.schedule.label} (${timezone}).`,
    lastErrorCode: 429,
  };
}
