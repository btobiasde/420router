export const CHART_MODES = [
  { value: "tokens", label: "Tokens" },
  { value: "requests", label: "Requests" },
  { value: "cost", label: "Cost" },
];

export const SERIES_COLORS = [
  "var(--color-series-1, #34e3a0)",
  "var(--color-series-2, oklch(74.6% 0.153 232.66))",
  "var(--color-series-3, oklch(74.6% 0.131 275))",
  "var(--color-series-4, oklch(87.9% 0.169 91.605))",
  "var(--color-series-5, oklch(71.2% 0.194 13.428))",
  "var(--color-series-6, oklch(85.5% 0.138 181.071))",
];

export const TOOLTIP_STYLE = {
  backgroundColor: "var(--color-surface-2)",
  border: "1px solid var(--color-border)",
  borderRadius: 0,
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  color: "var(--color-foreground)",
};

export const AXIS_TICK = {
  fontFamily: "var(--font-mono)",
  fontSize: 11,
  fill: "var(--color-muted)",
};

export const GRID_STROKE = "var(--color-w-5)";

export function fmtInt(n) {
  if (!Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("en-US");
}

export function fmtCompact(n) {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function fmtCost(n) {
  if (!Number.isFinite(n)) return "$0";
  const abs = Math.abs(n);
  if (abs > 0 && abs < 0.01) return `$${abs.toFixed(4)}`;
  if (abs < 10) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

export function fmtPct(ratio, digits = 1) {
  if (!Number.isFinite(ratio)) return "0%";
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function fmtDelta(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  const rounded = Math.round(pct * 10) / 10;
  if (Math.abs(rounded) < 0.05) return { text: "0%", dir: 0 };
  return { text: `${rounded > 0 ? "+" : ""}${rounded}%`, dir: rounded > 0 ? 1 : -1 };
}

export function fmtMetric(metric, value) {
  if (metric === "requests") return fmtInt(value);
  if (metric === "cost") return fmtCost(value);
  return fmtCompact(value);
}

export function fmtTime(iso) {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function fmtAxisTime(iso, bucketMs) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (bucketMs <= 60 * 60 * 1000) {
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function fmtDurationAgo(iso, nowMs = Date.now()) {
  if (!iso) return "Never";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "Never";
  const s = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function seriesColor(index) {
  return SERIES_COLORS[((index % SERIES_COLORS.length) + SERIES_COLORS.length) % SERIES_COLORS.length];
}

export function heatmapOpacity(count, max) {
  if (!count || !max) return 0;
  return 0.12 + 0.88 * (count / max);
}
