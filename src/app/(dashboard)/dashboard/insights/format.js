export const fmtUsd = (n) => {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  if (abs >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (abs >= 10) return `$${v.toFixed(1)}`;
  if (abs >= 0.01 || v === 0) return `$${v.toFixed(2)}`;
  return `$${v.toFixed(4)}`;
};

export const fmtTokens = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
};

export const fmtPct = (n) => `${((Number(n) || 0) * 100).toFixed(1)}%`;

export const fmtInt = (n) => new Intl.NumberFormat("en-US").format(Number(n) || 0);

export const fmtRelative = (iso) => {
  if (!iso) return "-";
  const diff = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(diff);
  const unit = abs >= 3600e3 ? ["h", 3600e3] : abs >= 60e3 ? ["m", 60e3] : ["s", 1e3];
  const val = Math.max(1, Math.round(abs / unit[1]));
  return diff >= 0 ? `in ${val}${unit[0]}` : `${val}${unit[0]} ago`;
};

export const shortDay = (key, bucket) => {
  if (!key) return "";
  if (bucket === "hour") return key.slice(11, 16);
  const d = new Date(`${key}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

export const SAVER_LABELS = {
  rtk: "RTK filters",
  headroom: "Headroom",
  caveman: "Caveman",
  ponytail: "Ponytail",
  customprompt: "Custom prompt",
  pxpipe: "PXPIPE",
};

export const SAVING_SOURCES = [
  { key: "cache", label: "Prompt cache", color: "var(--color-series-1, #34e3a0)" },
  { key: "rewrite", label: "Model rules", color: "var(--color-series-2, oklch(74.6% 0.153 232.66))" },
  { key: "rtk", label: "RTK filters", color: "var(--color-series-3, oklch(74.6% 0.131 275))" },
  { key: "headroom", label: "Headroom", color: "var(--color-series-4, oklch(87.9% 0.169 91.605))" },
];
