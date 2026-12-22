// Usage hours of a provider account: when the router may use it, and how much
// of its weekly limit has to stay for the person who owns it. Pure functions,
// shared by the account selection and the dashboard dialog.

import { isValidTimezone, zonedParts, zonedWallClockToUtcMs } from "./quotaPingSchedule.js";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
export const WEEK_MS = 7 * DAY_MS;

export const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const END_OF_DAY = "24:00";
export const MAX_WINDOWS = 14;
export const MIN_OWNER_PERCENT = 5;
export const MAX_OWNER_PERCENT = 95;
export const DEFAULT_OWNER_PERCENT = 60;
// Claude and Codex count a session from its first request for five hours.
const SESSION_MS = 5 * HOUR_MS;
const READING_MAX_AGE_MS = 6 * HOUR_MS;
const FIRST_READING_WAIT_MS = 15 * 1000;
const RETRY_READING_MS = 5 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;

function parseTime(value, allowEndOfDay) {
  const match = /^(\d{2}):(\d{2})$/.exec(typeof value === "string" ? value : "");
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (Number(match[2]) > 59 || minutes > DAY_MINUTES || (minutes === DAY_MINUTES && !allowEndOfDay)) return null;
  return minutes;
}

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Check and normalize user input. Returns { ok, value } or { ok: false, message }. */
export function validateUsageSchedule(input) {
  const fail = (message) => ({ ok: false, message });
  if (!isPlainObject(input)) return fail("Invalid usage hours");
  if (!isValidTimezone(input.timezone)) return fail("Choose a valid time zone");
  if (!Array.isArray(input.windows) || input.windows.length > MAX_WINDOWS) return fail("Invalid time windows");
  const enabled = input.enabled === true;
  if (enabled && input.windows.length === 0) return fail("Add at least one time window");
  const windows = [];
  for (const w of input.windows) {
    const days = Array.isArray(w?.days) ? [...new Set(w.days)].sort((a, b) => a - b) : [];
    if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return fail("Choose at least one day per time window");
    const start = parseTime(w.start, false);
    const end = parseTime(w.end, true);
    if (start === null || end === null || end === 0) return fail("Enter times as HH:MM");
    if (start === end) return fail("Start and end must differ");
    windows.push({ days, start: w.start, end: w.end });
  }
  const reserve = { enabled: input.reserve?.enabled === true, percent: input.reserve?.percent ?? DEFAULT_OWNER_PERCENT };
  if (typeof reserve.percent !== "number" || !(reserve.percent >= MIN_OWNER_PERCENT && reserve.percent <= MAX_OWNER_PERCENT)) {
    return fail(`The owner's share must be between ${MIN_OWNER_PERCENT} and ${MAX_OWNER_PERCENT} percent`);
  }
  let exception = null;
  if (input.exception) {
    const until = Date.parse(input.exception.until);
    if (!["allow", "block"].includes(input.exception.mode) || !Number.isFinite(until)) return fail("Choose an end for the exception");
    exception = { mode: input.exception.mode, until: new Date(until).toISOString() };
  }
  return { ok: true, value: { enabled, timezone: input.timezone, windows, freshSession: input.freshSession === true, reserve, exception } };
}

const PAST_DAYS = 2;
const FUTURE_DAYS = 22;
const CACHE_MS = HOUR_MS;
const CACHE_MAX = 200;
const intervalCache = new Map();

// Open periods in UTC, sorted and merged. Built from local dates, so a window
// keeps its wall-clock times across a daylight saving change.
function openIntervals(schedule, nowMs) {
  const key = `${schedule.timezone}|${JSON.stringify(schedule.windows)}`;
  const hit = intervalCache.get(key);
  if (hit && nowMs >= hit.at && nowMs - hit.at < CACHE_MS) return hit.intervals;

  const today = zonedParts(nowMs, schedule.timezone);
  const at = (offset, minutes) => {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day + offset + Math.floor(minutes / DAY_MINUTES)));
    const rest = minutes % DAY_MINUTES;
    return zonedWallClockToUtcMs({
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: Math.floor(rest / 60), minute: rest % 60,
    }, schedule.timezone);
  };
  const raw = [];
  for (let offset = -PAST_DAYS; offset <= FUTURE_DAYS; offset++) {
    const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day + offset)).getUTCDay() || 7;
    for (const w of schedule.windows) {
      if (!w.days.includes(weekday)) continue;
      const start = parseTime(w.start, false);
      const end = parseTime(w.end, true);
      raw.push([at(offset, start), at(offset, end > start ? end : end + DAY_MINUTES)]);
    }
  }
  raw.sort((a, b) => a[0] - b[0]);
  const intervals = [];
  for (const [start, end] of raw) {
    const last = intervals[intervals.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else if (end > start) intervals.push([start, end]);
  }
  intervalCache.delete(key);
  intervalCache.set(key, { at: nowMs, intervals });
  if (intervalCache.size > CACHE_MAX) intervalCache.delete(intervalCache.keys().next().value);
  return intervals;
}

const openTime = (intervals, from, to) =>
  intervals.reduce((sum, [start, end]) => sum + Math.max(0, Math.min(end, to) - Math.max(start, from)), 0);

/**
 * Share of the weekly limit that has to stay free right now. The owner needs
 * `percent` per week; only the part of their time that still falls into the
 * running weekly window counts. Everything after the reset is paid for by the
 * next window, so a reset before the owner is back means no reserve at all.
 */
export function ownerReserve(schedule, resetsAtMs, nowMs) {
  const intervals = openIntervals(schedule, nowMs);
  const ownerPerWeek = WEEK_MS - openTime(intervals, nowMs, nowMs + WEEK_MS);
  if (ownerPerWeek <= 0) return 0;
  const horizon = Math.min(Math.max(resetsAtMs, nowMs), nowMs + WEEK_MS);
  const ownerBeforeReset = horizon - nowMs - openTime(intervals, nowMs, horizon);
  return Math.round(schedule.reserve.percent * (ownerBeforeReset / ownerPerWeek) * 10) / 10;
}

// After its reset an old reading means an empty window that ends a week later.
function currentReading(reading, nowMs) {
  if (!reading || !Number.isFinite(reading.utilization) || nowMs - reading.at > READING_MAX_AGE_MS) return null;
  if (!Number.isFinite(reading.resetsAtMs)) return { utilization: reading.utilization, resetsAtMs: nowMs + WEEK_MS };
  if (reading.resetsAtMs > nowMs) return reading;
  return { utilization: 0, resetsAtMs: reading.resetsAtMs + WEEK_MS };
}

export function formatScheduleTime(ms, timezone, nowMs) {
  const farAway = Math.abs(ms - nowMs) >= WEEK_MS - DAY_MS;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", ...(farAway ? { day: "2-digit", month: "short" } : {}),
  }).format(new Date(ms)).replaceAll(",", "");
}

/**
 * May the router use the account now? null without an active schedule.
 *
 * @param {object|null} reading  weekly usage { utilization, resetsAtMs, at }
 * @param {number|null} readingFailedAt  last failed attempt to read the usage
 * @returns {null | { open, reason, opensAtMs, closesAtMs, reservePercent, usedPercent, resetsAtMs }}
 */
export function evaluateSchedule(schedule, { reading = null, readingFailedAt = null, nowMs = Date.now() } = {}) {
  if (schedule?.enabled !== true) return null;
  const state = { open: true, reason: null, opensAtMs: null, closesAtMs: null, reservePercent: null, usedPercent: null, resetsAtMs: null };
  const exceptionEnd = schedule.exception ? Date.parse(schedule.exception.until) : 0;
  if (exceptionEnd > nowMs && schedule.exception.mode === "allow") return { ...state, reason: "exception", closesAtMs: exceptionEnd };

  const lead = schedule.freshSession ? SESSION_MS : 0;
  // An always-open schedule has no end the owner could be waiting for.
  const usable = openIntervals(schedule, nowMs)
    .map(([start, end]) => [start, end - start >= 2 * WEEK_MS ? end : end - lead])
    .filter(([start, end]) => end > start);
  const nextOpen = (from) => {
    const interval = usable.find(([, end]) => end > from);
    return interval ? Math.max(interval[0], from) : nowMs + WEEK_MS;
  };
  if (exceptionEnd > nowMs) return { ...state, open: false, reason: "paused", opensAtMs: nextOpen(exceptionEnd) };

  const current = usable.find(([start, end]) => start <= nowMs && nowMs < end);
  if (!current) return { ...state, open: false, reason: "closed", opensAtMs: nextOpen(nowMs) };
  state.closesAtMs = current[1] - nowMs > 2 * WEEK_MS ? null : current[1];
  if (!schedule.reserve?.enabled) return state;

  const usage = currentReading(reading, nowMs);
  if (!usage) {
    const opensAtMs = readingFailedAt ? Math.max(readingFailedAt + RETRY_READING_MS, nowMs + MINUTE_MS) : nowMs + FIRST_READING_WAIT_MS;
    return { ...state, open: false, reason: "unknown", opensAtMs };
  }
  const reservePercent = ownerReserve(schedule, usage.resetsAtMs, nowMs);
  Object.assign(state, { reservePercent, usedPercent: usage.utilization, resetsAtMs: usage.resetsAtMs });
  if (reservePercent > 0 && usage.utilization >= 100 - reservePercent) {
    return { ...state, open: false, reason: "reserve", opensAtMs: nextOpen(usage.resetsAtMs) };
  }
  return state;
}

export function describeSchedule(state, timezone, nowMs = Date.now()) {
  if (!state) return null;
  const at = (ms) => formatScheduleTime(ms, timezone, nowMs);
  if (state.open) return state.closesAtMs ? `Open until ${at(state.closesAtMs)}` : "Always open";
  if (state.reason === "reserve") return `Owner's share reached, opens ${at(state.opensAtMs)}`;
  if (state.reason === "unknown") return "Waiting for the weekly usage";
  if (state.reason === "paused") return `Paused, opens ${at(state.opensAtMs)}`;
  return `Opens ${at(state.opensAtMs)}`;
}

/** Open parts of each weekday in minutes, Monday first, for the week preview. */
export function weekSegments(windows) {
  const days = Array.from({ length: 7 }, () => []);
  for (const w of windows || []) {
    const start = parseTime(w.start, false);
    const end = parseTime(w.end, true);
    if (start === null || end === null || start === end) continue;
    for (const day of w.days || []) {
      if (end > start) days[day - 1].push([start, end]);
      else {
        days[day - 1].push([start, DAY_MINUTES]);
        if (end > 0) days[day % 7].push([0, end]);
      }
    }
  }
  return days;
}
