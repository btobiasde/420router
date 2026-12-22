const LOCALE = "en-US";
const EMPTY = "-";

const toNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function formatInt(value) {
  const n = toNumber(value);
  return n === null ? EMPTY : new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }).format(n);
}

export function formatCompact(value) {
  const n = toNumber(value);
  if (n === null) return EMPTY;
  if (Math.abs(n) < 10000) return formatInt(n);
  return new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 2 }).format(n);
}

export function formatUsd(value) {
  const n = toNumber(value);
  if (n === null) return EMPTY;
  const abs = Math.abs(n);
  if (abs > 0 && abs < 0.01) return `$${n.toFixed(4)}`;
  const digits = abs >= 1000 ? 0 : 2;
  return new Intl.NumberFormat(LOCALE, {
    style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(n);
}

export function formatPercent(ratio, digits = 1) {
  const n = toNumber(ratio);
  return n === null ? EMPTY : `${(n * 100).toFixed(digits)}%`;
}

export function formatMs(value) {
  const n = toNumber(value);
  if (n === null) return EMPTY;
  if (n < 1000) return `${Math.round(n)} ms`;
  if (n < 60000) return `${(n / 1000).toFixed(1)} s`;
  return `${Math.floor(n / 60000)}m ${Math.round((n % 60000) / 1000)}s`;
}

const toDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function formatDateTime(value) {
  const d = toDate(value);
  return d ? d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : EMPTY;
}

export function formatTime(value) {
  const d = toDate(value);
  return d ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : EMPTY;
}

export function formatAgo(value, nowMs = Date.now()) {
  const d = toDate(value);
  if (!d) return EMPTY;
  const s = Math.max(0, Math.round((nowMs - d.getTime()) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
