export const ALL = "__all__";
export const DEFAULT_MODEL = "__default__";
export const CUSTOM_MODEL = "__custom__";
export const CUSTOM_INTERVAL = "custom";
export const MAX_LINES = 6;
export const MAX_TILE_SERIES = 4;
export const TOKEN_WARNING_PER_DAY = 200000;
export const SHORT_INTERVAL_SEC = 300;
export const INTERVAL_PRESETS = [60, 300, 900, 1800, 3600, 21600, 86400];
export const LINE_COLORS = [
  "var(--color-highlight)",
  "var(--color-info)",
  "var(--color-warning)",
  "var(--color-danger)",
  "var(--color-foreground)",
  "var(--color-muted)",
];

const DAY_SEC = 86400;
const FALLBACK = { prompt: "", maxTokens: 256, intervalSec: 300, timeoutSec: 60 };

export function isNum(n) {
  return typeof n === "number" && Number.isFinite(n);
}

export function fmtSpeed(v) {
  return isNum(v) ? v.toFixed(1) : "-";
}

export function fmtTps(v) {
  return isNum(v) ? `${v.toFixed(1)} tok/s` : "-";
}

export function fmtMs(ms) {
  if (!isNum(ms)) return "-";
  if (ms >= 60000) return `${(ms / 60000).toFixed(1)}m`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)}s`;
  return `${Math.round(ms)}ms`;
}

export function fmtInt(n) {
  return isNum(n) ? Math.round(n).toLocaleString("en-US") : "-";
}

export function fmtRate(percent) {
  return isNum(percent) ? `${percent.toFixed(1)}%` : "-";
}

export function fmtAxis(v) {
  if (!isNum(v)) return "0";
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function fmtClock(iso) {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtDayClock(iso) {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function niceMax(value) {
  if (!isNum(value) || value <= 1) return 1;
  const step = value >= 50 ? 10 : value >= 20 ? 5 : value >= 5 ? 2 : 1;
  return Math.ceil(value / step) * step;
}

export function intervalText(sec) {
  if (!isNum(sec) || sec <= 0) return "-";
  const units = [
    [DAY_SEC, "day", "d"],
    [3600, "hour", "h"],
    [60, "minute", "min"],
  ];
  for (const [size, word, short] of units) {
    if (sec % size !== 0) continue;
    const n = sec / size;
    return n === 1 ? `every ${word}` : `every ${n} ${short}`;
  }
  return `every ${sec} s`;
}

export function seriesKey(taskId, connectionId) {
  return `${taskId}::${connectionId}`;
}

export function seriesLabel(entry, showTask) {
  return showTask && entry.taskName ? `${entry.taskName} - ${entry.accountName}` : entry.accountName;
}

export function filterRows(rows, taskId, connectionId) {
  return (rows || []).filter((r) => (taskId === ALL || String(r.taskId) === taskId) && (connectionId === ALL || r.connectionId === connectionId));
}

export function accountFilterOptions(accounts, taskId) {
  const seen = new Map();
  for (const a of filterRows(accounts, taskId, ALL)) {
    if (!seen.has(a.connectionId)) seen.set(a.connectionId, a.accountName);
  }
  return [{ value: ALL, label: "All accounts" }, ...[...seen].map(([value, label]) => ({ value, label }))];
}

export function selectedLines(keys, picked, max = MAX_LINES) {
  if (picked) {
    const kept = picked.filter((k) => keys.includes(k)).slice(0, max);
    if (kept.length || !picked.length) return kept;
  }
  return keys.slice(0, max);
}

export function toggleLine(selected, key, max = MAX_LINES) {
  if (selected.includes(key)) return selected.filter((k) => k !== key);
  return [...selected, key].slice(-max);
}

export function lineColors(keys, visible) {
  const colors = {};
  const used = new Set();
  const size = LINE_COLORS.length;
  keys.forEach((key, index) => {
    if (!visible.includes(key)) return;
    let slot = index % size;
    for (let step = 0; step < size && used.has(slot); step += 1) slot = (slot + 1) % size;
    used.add(slot);
    colors[key] = LINE_COLORS[slot];
  });
  return colors;
}

export function taskMedian(accounts, taskId) {
  const values = (accounts || [])
    .filter((a) => a.taskId === taskId && isNum(a.day?.tpsMedian))
    .map((a) => a.day.tpsMedian)
    .sort((a, b) => a - b);
  return values.length ? values[Math.floor(values.length / 2)] : null;
}

export function taskTarget(task) {
  const account = task.connectionId
    ? task.accountName || "Unknown account"
    : `All accounts (${task.accountCount ?? 0})`;
  return { provider: task.providerName || task.provider, account, model: task.model || "Default model" };
}

export function taskStatus(task) {
  if (task.running) return { label: "Running", variant: "primary", detail: null };
  if (!task.enabled) return { label: "Paused", variant: "default", detail: task.problem || null };
  if (task.problem) return { label: "Problem", variant: "warning", detail: task.problem };
  return { label: "Active", variant: "success", detail: null };
}

function intervalDraft(intervalSec) {
  const preset = INTERVAL_PRESETS.includes(intervalSec);
  return {
    intervalChoice: preset ? String(intervalSec) : CUSTOM_INTERVAL,
    customMinutes: preset ? "" : String(Number((intervalSec / 60).toFixed(4))),
  };
}

export function draftFromTask(task, defaults, mode) {
  const base = { ...FALLBACK, ...(defaults || {}) };
  const source = task || {};
  const name = source.name ? (mode === "duplicate" ? `${source.name} copy` : source.name) : "";
  return {
    name,
    provider: source.provider || "",
    connectionId: source.connectionId || ALL,
    modelChoice: source.model ? source.model : DEFAULT_MODEL,
    customModel: "",
    prompt: source.prompt ?? base.prompt,
    maxTokens: String(source.maxTokens ?? base.maxTokens),
    timeoutSec: String(source.timeoutSec ?? base.timeoutSec),
    ...intervalDraft(source.intervalSec ?? base.intervalSec),
  };
}

export function draftModel(draft) {
  if (draft.modelChoice === DEFAULT_MODEL) return null;
  if (draft.modelChoice === CUSTOM_MODEL) return draft.customModel.trim() || null;
  return draft.modelChoice;
}

export function draftIntervalSec(draft) {
  if (draft.intervalChoice !== CUSTOM_INTERVAL) return Number(draft.intervalChoice);
  const minutes = Number(draft.customMinutes);
  return draft.customMinutes.trim() && Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes * 60) : NaN;
}

function rangeError(value, min, max, unit) {
  if (!Number.isInteger(value) || value <= 0) return "Enter a whole number";
  if (isNum(min) && value < min) return `Minimum is ${fmtInt(min)}${unit}`;
  if (isNum(max) && value > max) return `Maximum is ${fmtInt(max)}${unit}`;
  return null;
}

function minutesText(sec) {
  return `${Number((sec / 60).toFixed(2))} min`;
}

export function validateDraft(draft, limits) {
  const lim = limits || {};
  const errors = {};
  if (!draft.name.trim()) errors.name = "Name is required";
  if (!draft.provider) errors.provider = "Choose a provider";
  if (draft.modelChoice === CUSTOM_MODEL && !draft.customModel.trim()) errors.customModel = "Enter a model ID";
  const interval = draftIntervalSec(draft);
  if (!Number.isFinite(interval) || interval <= 0) errors.interval = "Enter the interval in minutes";
  else if (isNum(lim.minIntervalSec) && interval < lim.minIntervalSec) errors.interval = `Minimum is ${minutesText(lim.minIntervalSec)}`;
  else if (isNum(lim.maxIntervalSec) && interval > lim.maxIntervalSec) errors.interval = `Maximum is ${minutesText(lim.maxIntervalSec)}`;
  if (!draft.prompt.trim()) errors.prompt = "Prompt is required";
  else if (isNum(lim.maxPromptLength) && draft.prompt.length > lim.maxPromptLength) errors.prompt = `Maximum is ${fmtInt(lim.maxPromptLength)} characters`;
  const tokens = rangeError(Number(draft.maxTokens), lim.minTokens, lim.maxTokens, " tokens");
  if (tokens) errors.maxTokens = tokens;
  const timeout = rangeError(Number(draft.timeoutSec), lim.minTimeoutSec, lim.maxTimeoutSec, " s");
  if (timeout) errors.timeoutSec = timeout;
  return errors;
}

export function draftToPayload(draft) {
  return {
    name: draft.name.trim(),
    provider: draft.provider,
    connectionId: draft.connectionId === ALL ? null : draft.connectionId,
    model: draftModel(draft),
    prompt: draft.prompt,
    maxTokens: Number(draft.maxTokens),
    intervalSec: draftIntervalSec(draft),
    timeoutSec: Number(draft.timeoutSec),
  };
}

export function startsNewSeries(draft, task) {
  if (!task) return false;
  return draft.prompt !== task.prompt
    || Number(draft.maxTokens) !== task.maxTokens
    || draftModel(draft) !== (task.model || null);
}

export function estimateUsage({ intervalSec, maxTokens, accounts, subscription }) {
  if (!isNum(intervalSec) || intervalSec <= 0 || !isNum(maxTokens) || maxTokens <= 0) return null;
  const runsPerDay = Math.ceil(DAY_SEC / intervalSec);
  const requestsPerDay = runsPerDay * accounts;
  const tokensPerDay = requestsPerDay * maxTokens;
  const warning = tokensPerDay > TOKEN_WARNING_PER_DAY
    || Boolean(subscription && accounts > 0 && intervalSec < SHORT_INTERVAL_SEC);
  return { runsPerDay, accounts, requestsPerDay, tokensPerDay, warning };
}
