// Time-of-day pricing. A pricing object keeps its flat rates (= off-peak) and may
// carry `peak: { timezone, windows: [{ days, start, end }], holidays, rates }`.
// days: 1 = Monday .. 7 = Sunday; end <= start runs into the next day.

import { isValidTimezone, zonedParts, zonedWallClockToUtcMs, zoneOffsetMs } from "../utils/timeZone.js";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;
const SLOT_MS = 15 * MINUTE_MS;
const BEIJING_OFFSET_MS = 8 * 60 * MINUTE_MS;
const LOOKAHEAD_DAYS = 40;
const OFFSET_CACHE_MAX = 5000;
const RATE_KEYS = ["input", "output", "cached", "reasoning", "cache_creation"];

export const MAX_PEAK_WINDOWS = 14;

// Chinese public holidays as Beijing calendar dates [month, first day, last day].
// 2027: State Council notice of 5 Nov 2026. Make-up workdays fall on weekends and
// stay off-peak anyway. Years without an entry have no holidays.
const CN_HOLIDAYS = {
  2027: [[1, 1, 3], [2, 5, 13], [4, 3, 5], [5, 1, 5], [6, 9, 9], [9, 15, 15], [10, 1, 7]],
};
const CN_HOLIDAY_DAYS = new Set(
  Object.entries(CN_HOLIDAYS).flatMap(([year, ranges]) => ranges.flatMap(([month, first, last]) =>
    Array.from({ length: last - first + 1 }, (_, i) => Date.UTC(Number(year), month - 1, first + i) / DAY_MS))),
);

// DeepSeek API peak hours, https://api-docs.deepseek.com/quick_start/pricing (read 22 Dec 2026).
export const DEEPSEEK_SCHEDULE = {
  timezone: "UTC",
  windows: [
    { days: [1, 2, 3, 4, 5], start: "01:00", end: "04:00" },
    { days: [1, 2, 3, 4, 5], start: "06:00", end: "10:00" },
  ],
  holidays: "CN",
};

/** Off-peak rates plus a doubled peak tier in DeepSeek's hours. */
export function deepseekPeakPricing({ input, output, cached }, { holidays = DEEPSEEK_SCHEDULE.holidays } = {}) {
  const tier = (factor) => ({
    input: input * factor, output: output * factor, cached: cached * factor, reasoning: output * factor, cache_creation: input * factor,
  });
  return { ...tier(1), peak: { ...DEEPSEEK_SCHEDULE, holidays, rates: tier(2) } };
}

// Subscription plans whose quota use depends on the time. Display only: these
// never change a dollar cost.
const GLM_PLAN = {
  name: "GLM Coding Plan",
  timezone: "Asia/Singapore",
  windows: [{ days: [1, 2, 3, 4, 5], start: "14:00", end: "18:00" }],
  holidays: null,
  peakNote: "usage counts 100%",
  offPeakNote: "usage counts 50%",
  source: "https://docs.z.ai/devpack/overview",
};
export const PLAN_PEAK_HOURS = {
  glm: GLM_PLAN,
  "glm-cn": GLM_PLAN,
  "xiaomi-tokenplan": {
    name: "Xiaomi MiMo Token Plan",
    timezone: "Asia/Shanghai",
    windows: [{ days: [1, 2, 3, 4, 5, 6, 7], start: "08:00", end: "24:00" }],
    holidays: null,
    peakNote: "usage counts 100%",
    offPeakNote: "usage counts 80%",
    source: "https://mimo.mi.com/docs/en-US/tokenplan/Token%20Plan/subscription",
  },
};

function parseTime(value, allowEndOfDay) {
  const match = /^(\d{2}):(\d{2})$/.exec(typeof value === "string" ? value : "");
  if (!match || Number(match[2]) > 59) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes < DAY_MINUTES || (allowEndOfDay && minutes === DAY_MINUTES) ? minutes : null;
}

const compiled = new WeakMap();

function compile(schedule) {
  let windows = compiled.get(schedule);
  if (windows) return windows;
  windows = [];
  for (const w of schedule.windows || []) {
    const start = parseTime(w?.start, false);
    const end = parseTime(w?.end, true);
    if (start === null || end === null || !Array.isArray(w.days)) continue;
    windows.push({ days: new Set(w.days), start, end });
  }
  compiled.set(schedule, windows);
  return windows;
}

const offsets = new Map();

function remember(key, value) {
  if (offsets.size >= OFFSET_CACHE_MAX) offsets.clear();
  offsets.set(key, value);
  return value;
}

// Zone offset, cached per UTC day so large row sets do not hit Intl per row.
// Days with a DST change are cached per quarter hour instead.
function offsetAt(timezone, atMs) {
  if (timezone === "UTC") return 0;
  const day = Math.floor(atMs / DAY_MS);
  const dayKey = `${timezone}|${day}`;
  let offset = offsets.get(dayKey);
  if (offset === undefined) {
    const first = zoneOffsetMs(day * DAY_MS, timezone);
    offset = remember(dayKey, zoneOffsetMs((day + 1) * DAY_MS, timezone) === first ? first : null);
  }
  if (offset !== null) return offset;
  const slot = Math.floor(atMs / SLOT_MS);
  const slotKey = `${timezone}|s${slot}`;
  return offsets.get(slotKey) ?? remember(slotKey, zoneOffsetMs(slot * SLOT_MS, timezone));
}

const weekdayOf = (epochDay) => ((((epochDay + 3) % 7) + 7) % 7) + 1;

/** Is `atMs` inside a peak window of the schedule? */
export function isPeak(peak, atMs) {
  if (!peak || !Number.isFinite(atMs)) return false;
  if (peak.holidays === "CN" && CN_HOLIDAY_DAYS.has(Math.floor((atMs + BEIJING_OFFSET_MS) / DAY_MS))) return false;
  const local = atMs + offsetAt(peak.timezone, atMs);
  const day = Math.floor(local / DAY_MS);
  const minute = Math.floor((local - day * DAY_MS) / MINUTE_MS);
  const today = weekdayOf(day);
  const yesterday = weekdayOf(day - 1);
  return compile(peak).some(({ days, start, end }) => (end > start
    ? days.has(today) && minute >= start && minute < end
    : (days.has(today) && minute >= start) || (days.has(yesterday) && minute < end)));
}

/** The pricing object as it is billed during peak hours. */
export function applyPeak(pricing) {
  const rates = pricing?.peak?.rates;
  if (!rates) return pricing;
  const input = rates.input ?? pricing.input;
  const output = rates.output ?? pricing.output;
  const scaled = (key) => (pricing[key] === undefined || !pricing.input ? pricing[key] : (pricing[key] * input) / pricing.input);
  const next = { ...pricing, input, output };
  const derived = {
    cached: rates.cached ?? scaled("cached"),
    reasoning: rates.reasoning ?? (pricing.reasoning === undefined ? undefined : output),
    cache_creation: rates.cache_creation ?? scaled("cache_creation"),
    cache_creation_1h: scaled("cache_creation_1h"),
  };
  for (const [key, value] of Object.entries(derived)) {
    if (value !== undefined) next[key] = value;
  }
  // The long-context tier keeps its surcharge: each of its rates grows by the peak factor.
  if (pricing.long_context) {
    const factor = (key) => {
      const base = pricing[key] ? key : key === "reasoning" ? "output" : "input";
      return pricing[base] ? next[base] / pricing[base] : 1;
    };
    next.long_context = Object.fromEntries(Object.entries(pricing.long_context).map(([key, value]) => [key, key === "threshold" ? value : value * factor(key)]));
  }
  return next;
}

/** The rates valid at `atMs`. Flat pricing is returned as is. */
export function effectiveRates(pricing, atMs = Date.now()) {
  return isPeak(pricing?.peak, atMs) ? applyPeak(pricing) : pricing;
}

function toUtcMs(epochDay, minutes, timezone) {
  const naive = epochDay * DAY_MS + minutes * MINUTE_MS;
  if (timezone === "UTC") return naive;
  const d = new Date(naive);
  return zonedWallClockToUtcMs({
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(),
  }, timezone);
}

/** Current state and when it flips next. `until` is null if it never does. */
export function nextChange(peak, nowMs = Date.now()) {
  const state = isPeak(peak, nowMs);
  if (!peak) return { peak: false, until: null };
  const windows = compile(peak);
  const today = Math.floor((nowMs + offsetAt(peak.timezone, nowMs)) / DAY_MS);
  let pending = [];
  for (let day = today - 1; day <= today + LOOKAHEAD_DAYS; day++) {
    for (const { days, start, end } of windows) {
      if (!days.has(weekdayOf(day))) continue;
      pending.push(toUtcMs(day, start, peak.timezone), toUtcMs(end > start ? day : day + 1, end, peak.timezone));
    }
    if (peak.holidays === "CN") pending.push((day + 1) * DAY_MS - BEIJING_OFFSET_MS);
    const settled = toUtcMs(day + 1, 0, peak.timezone);
    pending.sort((a, b) => a - b);
    const until = pending.find((ms) => ms > nowMs && ms < settled && isPeak(peak, ms) !== state);
    if (until !== undefined) return { peak: state, until };
    pending = pending.filter((ms) => ms >= settled);
  }
  return { peak: state, until: null };
}

const clock = (parts) => `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;

/** The windows of this week as wall-clock times of another zone, equal times merged. */
export function windowsInZone(schedule, zone, nowMs = Date.now()) {
  const today = Math.floor((nowMs + offsetAt(schedule.timezone, nowMs)) / DAY_MS);
  const merged = new Map();
  for (const { days, start, end } of compile(schedule)) {
    for (const weekday of days) {
      const day = today + ((weekday - weekdayOf(today) + 7) % 7);
      const from = zonedParts(toUtcMs(day, start, schedule.timezone), zone);
      const to = zonedParts(toUtcMs(end > start ? day : day + 1, end, schedule.timezone), zone);
      const range = { start: clock(from), end: clock(to) === "00:00" ? "24:00" : clock(to) };
      const key = `${range.start}-${range.end}`;
      if (!merged.has(key)) merged.set(key, { ...range, days: new Set() });
      merged.get(key).days.add(weekdayOf(Date.UTC(from.year, from.month - 1, from.day) / DAY_MS));
    }
  }
  return [...merged.values()]
    .map((w) => ({ ...w, days: [...w.days].sort((a, b) => a - b) }))
    .sort((a, b) => a.start.localeCompare(b.start));
}

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Check and normalize user input. Returns { ok, value } or { ok: false, message }. */
export function validatePeak(input) {
  const fail = (message) => ({ ok: false, message });
  if (!isPlainObject(input)) return fail("Invalid peak hours");
  if (!isValidTimezone(input.timezone)) return fail("Choose a valid time zone");
  if (!Array.isArray(input.windows) || input.windows.length === 0) return fail("Add at least one time window");
  if (input.windows.length > MAX_PEAK_WINDOWS) return fail(`Use at most ${MAX_PEAK_WINDOWS} time windows`);
  const windows = [];
  for (const w of input.windows) {
    const days = Array.isArray(w?.days) ? [...new Set(w.days)].sort((a, b) => a - b) : [];
    if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return fail("Choose at least one day per time window");
    if (parseTime(w.start, false) === null || parseTime(w.end, true) === null) return fail("Enter times as HH:MM");
    windows.push({ days, start: w.start, end: w.end });
  }
  const holidays = input.holidays ?? null;
  if (holidays !== null && holidays !== "CN") return fail("Unknown holiday calendar");
  if (!isPlainObject(input.rates)) return fail("Enter the peak rates");
  const rates = {};
  for (const [key, value] of Object.entries(input.rates)) {
    if (!RATE_KEYS.includes(key)) return fail(`Invalid peak rate field: ${key}`);
    if (!Number.isFinite(value) || value < 0) return fail("Peak rates must be non-negative numbers");
    rates[key] = value;
  }
  if (rates.input === undefined || rates.output === undefined) return fail("Enter the peak input and output rates");
  return { ok: true, value: { timezone: input.timezone, windows, holidays, rates } };
}
