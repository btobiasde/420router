// Pure rules for the event log, shared by Claude and Codex. No I/O.
import {
  RESET_JITTER_MS,
  RESET_MIN_SHIFT_MS,
  RESET_TOLERANCE_MS,
  dropped,
  isEarlyReset,
  isEarlySessionReset,
} from "@/shared/services/resetAlertModel.js";

export const EVENT_GROUPS = {
  resets: ["weekly_reset", "weekly_reset_early", "session_reset_early"],
  tokens: ["reset_token_received", "reset_token_used"],
  limits: ["weekly_limit_reached"],
};
export const EVENT_TYPES = Object.values(EVENT_GROUPS).flat();

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const LONG_WINDOW_MS = 6 * HOUR_MS;
const DEDUPE_BUCKET_MS = 10 * 60 * 1000;
const LIMIT_PERCENT = 100;

// Some Codex plans report the weekly window under "session", so the length
// decides. Without a reported length a window once seen as long stays long.
export function isLongWindow({ name, windowSeconds, resetAt }, previous, now) {
  if (windowSeconds > 0) return windowSeconds * 1000 > LONG_WINDOW_MS;
  if (/weekly/.test(name) || previous?.long) return true;
  return Date.parse(resetAt) - now > LONG_WINDOW_MS;
}

export function dedupeKeys(base, timeMs) {
  const bucket = Number.isFinite(timeMs) ? Math.round(timeMs / DEDUPE_BUCKET_MS) : 0;
  // Neighbours count too, so jitter across a bucket edge stays one event.
  return { key: `${base}:${bucket}`, near: [`${base}:${bucket - 1}`, `${base}:${bucket + 1}`] };
}

export function formatSpan(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes % 60} m`;
  return `${minutes} m`;
}

// "Weekly", "Spark Weekly", "Review Session"
function scopeLabel(name, long) {
  const prefix = name.replace(/_?(weekly|session)$/, "");
  const base = long ? "Weekly" : "Session";
  return prefix ? `${prefix.charAt(0).toUpperCase()}${prefix.slice(1)} ${base.toLowerCase()}` : base;
}

function iso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function windowEvent(type, account, name, window, before, now, { at = now, keyTime } = {}) {
  const long = type !== "session_reset_early";
  const label = scopeLabel(name, long);
  const prevReset = Date.parse(before?.resetAt);
  const nextReset = Date.parse(window?.resetAt);
  const earlyByMs = prevReset - now;
  let title = `${label} limit reset`;
  if (type === "weekly_limit_reached") title = `${label} limit reached`;
  else if (type !== "weekly_reset") {
    const subject = label === "Weekly" ? "Reset early" : `${label} reset early`;
    title = `${subject}, ${formatSpan(earlyByMs)} before the planned time`;
  }
  return {
    type,
    ...account,
    windowName: name,
    timestamp: iso(at),
    title,
    detail: {
      window: label,
      usedBefore: before?.used ?? null,
      usedAfter: window?.used ?? null,
      oldResetAt: before?.resetAt || null,
      newResetAt: window?.resetAt || null,
      noticedAt: iso(now),
      ...(type.endsWith("_early") ? { earlyByMs } : {}),
    },
    dedupe: dedupeKeys(
      `${type}:${account.provider}:${account.connectionId}:${name}`,
      keyTime ?? (type === "weekly_limit_reached" ? nextReset : prevReset),
    ),
  };
}

// The deadline that passed last. After weeks offline that is not the stored one.
function lastDeadline(prevReset, nextReset, window, now) {
  const length = window.windowSeconds > 0 ? window.windowSeconds * 1000 : WEEK_MS;
  if (nextReset - prevReset < 2 * length - RESET_MIN_SHIFT_MS) return Math.min(prevReset, now);
  return prevReset + Math.max(0, Math.floor((now - prevReset) / length)) * length;
}

// windows: { [name]: { used, resetAt, long, main, windowSeconds? } }
export function detectWindowEvents(previous, current, { account, now, minRemainingMs = RESET_TOLERANCE_MS, tokenUsed = false }) {
  const events = [];
  for (const [name, window] of Object.entries(current)) {
    const before = previous?.[name];
    if (!before) continue;
    const prevReset = Date.parse(before.resetAt);
    const nextReset = Date.parse(window.resetAt);
    const moved = nextReset > prevReset + RESET_MIN_SHIFT_MS;
    if (!window.long) {
      if (!tokenUsed && isEarlySessionReset(before, window, now)) {
        events.push(windowEvent("session_reset_early", account, name, window, before, now));
      }
      continue;
    }
    if (moved && prevReset - now <= minRemainingMs) {
      if (window.main) {
        const at = lastDeadline(prevReset, nextReset, window, now);
        events.push(windowEvent("weekly_reset", account, name, window, before, now, { at }));
      }
    } else if (!tokenUsed && isEarlyReset(before, window, now, { minRemainingMs })) {
      events.push(windowEvent("weekly_reset_early", account, name, window, before, now));
    }
    const newWindow = Math.abs(nextReset - prevReset) > RESET_MIN_SHIFT_MS;
    if (window.used >= LIMIT_PERCENT && (before.used < LIMIT_PERCENT || newWindow)) {
      events.push(windowEvent("weekly_limit_reached", account, name, window, before, now));
    }
  }
  return events;
}

export function anyDrop(previous, current) {
  return Object.entries(current).some(([name, window]) => dropped(previous?.[name]?.used, window.used));
}

export function tokenEvent(type, account, token, now, weeklyResetAt) {
  const label = token.label || "Reset token";
  const received = type === "reset_token_received";
  return {
    type,
    ...account,
    grantId: token.id,
    timestamp: iso(now),
    title: `${received ? "Received" : "Used"} a reset token: ${label}`,
    detail: {
      token: label,
      left: token.left ?? null,
      leftBefore: token.prevLeft ?? null,
      clears: token.clears || [],
      expiresAt: token.expiresAt || null,
      noticedAt: iso(now),
    },
    dedupe: dedupeKeys(
      `${type}:${account.provider}:${account.connectionId}:${token.id}:${token.expiresAt || ""}:${token.prevLeft ?? "-"}>${token.left}`,
      Date.parse(weeklyResetAt),
    ),
  };
}

// Keeps the last known deadline while upstream reports none (no usage yet).
export function carryDeadline(previous, next) {
  if (next.resetAt || !previous?.resetAt) return next;
  return { ...next, resetAt: previous.resetAt, used: previous.used, shownUsed: next.used };
}

export function sameReading(left, right) {
  if (!left || !right) return false;
  if (left.used !== right.used || left.shownUsed !== right.shownUsed) return false;
  if (left.resetAt === right.resetAt) return true;
  return Math.abs(Date.parse(left.resetAt) - Date.parse(right.resetAt)) <= RESET_JITTER_MS;
}
