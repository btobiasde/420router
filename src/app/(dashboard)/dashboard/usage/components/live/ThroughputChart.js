"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, SegmentedControl, Skeleton } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { AXIS_TICK, OTHER_KEY, TOOLTIP_STYLE, fmtClock, fmtInt, fmtTok, modelColorForKey, modelKeyLabel, usePrefersReducedMotion } from "./useLiveUsage";

const METRICS = [
  { value: "outTokS", label: "Output tok/s", unit: "tok/s", hint: "Output tokens per second, completed requests, stacked by model." },
  { value: "inTokMin", label: "In tok/min", unit: "tok/min", hint: "Tokens from completed requests per minute - not an instantaneous input rate." },
  { value: "reqMin", label: "Req/min", unit: "req/min", hint: "Completed requests per minute." },
];

function numericValue(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function resolveMinutesLabel(series, minutes, windowMinutes) {
  const explicit =
 typeof minutes === "number" && Number.isFinite(minutes)
 ? minutes
 : typeof windowMinutes === "number" && Number.isFinite(windowMinutes)
 ? windowMinutes
 : null;
  if (explicit !== null && explicit > 0) {
 const rounded = Math.round(explicit);
 return rounded === 1 ? "1 minute" : `${rounded} minutes`;
  }
  if (Array.isArray(series) && series.length >= 2) {
 const first = Date.parse(series[0]?.t);
 const last = Date.parse(series[series.length - 1]?.t);
 if (Number.isFinite(first) && Number.isFinite(last) && last >= first) {
 const span = Math.round((last - first) / 60000);
 if (span >= 1) return span === 1 ? "1 minute" : `${span} minutes`;
 }
  }
  return "60 minutes";
}

function seriesKey(index) {
  return `s${index}`;
}

function seriesIndex(dataKey) {
  const match = /^s(\d+)$/.exec(String(dataKey ?? ""));
  return match ? Number(match[1]) : -1;
}

function formatMetricValue(value, metricOpt) {
  return metricOpt?.value === "reqMin" ? fmtInt(value) : fmtTok(value);
}

function ThroughputTooltip({ active, payload, metricOpt, models }) {
  if (!active || !Array.isArray(payload) || payload.length === 0) return null;
  const unit = metricOpt?.unit || "";
  const t = payload[0]?.payload?.t;
  const rows = payload
 .map((entry) => {
 const index = seriesIndex(entry?.dataKey);
 const key = index >= 0 && Array.isArray(models) ? String(models[index] ?? "") : String(entry?.dataKey ?? "");
 return {
 key,
 label: modelKeyLabel(key),
 value: numericValue(entry?.value),
 color: index >= 0 ? modelColorForKey(key, index) : entry?.color || entry?.fill || modelColorForKey(key, 0),
 };
 })
 .sort((a, b) => b.value - a.value);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const visible = rows.filter((row) => row.value > 0);

  return (
 <div style={TOOLTIP_STYLE} className="min-w-[180px] max-w-[260px] px-2.5 py-2 text-w-90">
 <div className="mb-1.5 text-[11px] font-semibold tracking-tight text-w-90">{fmtClock(t)}</div>
 {visible.length === 0 ? (
 <div className="py-0.5 text-[12px] text-muted">No completed requests</div>
 ) : (
 visible.map((row) => (
 <div key={row.key} className="flex items-center gap-1.5 py-0.5">
 <span aria-hidden="true" className="size-2 shrink-0 " style={{ backgroundColor: row.color }} />
 <span className="min-w-0 max-w-[140px] flex-1 truncate text-[12px] text-muted" title={row.label}>
 {row.label}
 </span>
 <span className="tabular-nums text-[12px] text-w-90">
 {formatMetricValue(row.value, metricOpt)} <span className="text-faint">{unit}</span>
 </span>
 </div>
 ))
 )}
 <div className="mt-1.5 flex items-center justify-between gap-3 border-t border-w-8 pt-1.5 text-[12px] font-medium text-w-90">
 <span>Total</span>
 <span className="tabular-nums">
 {formatMetricValue(total, metricOpt)} <span className="font-normal text-faint">{unit}</span>
 </span>
 </div>
 </div>
  );
}

export function ThroughputChart({ series, models, isolatedModel, hoveredModel, onHoverModel, onToggleModel, filterActive = false, minutes, windowMinutes }) {
  const [metric, setMetric] = useState("outTokS");
  const [cursorT, setCursorT] = useState(null);
  const [mouseInChart, setMouseInChart] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const isAnimationActive = !reducedMotion;
  const metricOpt = METRICS.find((m) => m.value === metric) || METRICS[0];
  const modelKeys = useMemo(() => (Array.isArray(models) ? models.filter(Boolean) : []), [models]);

  const rows = useMemo(() => {
 if (!Array.isArray(series)) return [];
 return series.map((bucket) => {
 const row = { t: bucket?.t ?? null, total: 0 };
 modelKeys.forEach((key, index) => {
 const value = numericValue(bucket?.models?.[key]?.[metric]);
 row[seriesKey(index)] = value;
 row.total += value;
 });
 return row;
 });
  }, [series, modelKeys, metric]);

  const isLoading = series == null;
  const isEmpty = useMemo(() => {
 if (isLoading) return false;
 if (!Array.isArray(series) || series.length === 0 || modelKeys.length === 0) return true;
 return !series.some((b) => modelKeys.some((k) => ["outTokS", "inTokMin", "reqMin"].some((m) => numericValue(b?.models?.[k]?.[m]) > 0)));
  }, [isLoading, series, modelKeys]);
  const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
  const activeModel = (hoveredModel && modelKeys.includes(hoveredModel) ? hoveredModel : null) || (isolatedModel && modelKeys.includes(isolatedModel) ? isolatedModel : null);
  const minutesLabel = resolveMinutesLabel(series, minutes, windowMinutes);

  const cursorIndex = cursorT === null ? -1 : rows.findIndex((r) => r.t === cursorT);
  const cursorRow = cursorIndex >= 0 ? rows[cursorIndex] : null;

  const getTopModel = (row) => {
 if (!row) return null;
 let best = null;
 modelKeys.forEach((key, index) => {
 const value = numericValue(row[seriesKey(index)]);
 if (value > 0 && (!best || value > best.value)) best = { key, value };
 });
 return best;
  };

  const cursorTop = getTopModel(cursorRow);
  const announcement = cursorRow
 ? `${fmtClock(cursorRow.t).slice(0, 5)} total ${formatMetricValue(cursorRow.total, metricOpt)} ${metricOpt.unit}, top ${cursorTop ? `${modelKeyLabel(cursorTop.key)} ${formatMetricValue(cursorTop.value, metricOpt)}` : "-"}`
 : "";

  const moveCursor = (next) => {
 const clamped = Math.max(0, Math.min(rows.length - 1, next));
 setCursorT(rows[clamped]?.t ?? null);
 const top = getTopModel(rows[clamped]);
 if (top) onHoverModel?.(top.key);
  };

  const handleMetricChange = (nextMetric) => {
 setMetric(nextMetric);
 setCursorT(null);
 onHoverModel?.(null);
  };

  const handleKeyDown = (event) => {
 if (isEmpty || rows.length === 0) return;
 if (event.key === "ArrowRight") {
 event.preventDefault();
 moveCursor(cursorIndex < 0 ? rows.length - 1 : cursorIndex + 1);
 } else if (event.key === "ArrowLeft") {
 event.preventDefault();
 moveCursor(cursorIndex < 0 ? 0 : cursorIndex - 1);
 } else if (event.key === "Home") {
 event.preventDefault();
 moveCursor(0);
 } else if (event.key === "End") {
 event.preventDefault();
 moveCursor(rows.length - 1);
 } else if (event.key === "Enter" || event.key === " ") {
 if (cursorRow) {
 event.preventDefault();
 const top = getTopModel(cursorRow);
 if (top) onToggleModel?.(top.key);
 }
 } else if (event.key === "Escape") {
 event.preventDefault();
 event.stopPropagation();
 setCursorT(null);
 onHoverModel?.(null);
 }
  };

  const metricControl = (
 <div role="group" aria-label="Chart metric" className="shrink-0">
 <SegmentedControl
 options={METRICS.map((m) => ({ value: m.value, label: m.label }))}
 value={metric}
 onChange={handleMetricChange}
 size="sm"
 />
 </div>
  );

  return (
 <Card title="Throughput" action={metricControl} className="flex h-full min-w-0 flex-col p-3 sm:p-4">
 {isLoading ? (
 <div role="status" aria-busy="true">
 <span className="sr-only">Loading throughput</span>
 <Skeleton className="min-h-56 w-full flex-1 sm:min-h-72" />
 </div>
 ) : isEmpty ? (
 <div className="flex min-h-56 flex-1 flex-col items-center justify-center gap-1 px-4 text-center sm:min-h-72">
 <span aria-hidden="true" className="material-symbols-outlined text-[22px] text-foreground">
 speed
 </span>
 <p className="text-sm font-medium tracking-tight text-w-90">No completed requests in the last {minutesLabel}.</p>
 <p className="max-w-[440px] text-xs leading-relaxed text-muted">
 Session-tracked traffic appears here automatically. Warmups without a user turn are excluded.
 </p>
 <Link
 href="/dashboard/usage?tab=requests"
 className={cn(
 "mt-2 inline-flex h-6 items-center justify-center gap-1 px-2 text-[11px] font-medium tracking-tight",
 "text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 hover:text-w-90",
 "active:bg-w-10 focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
 )}
 >
 Open request details
 <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
 arrow_forward
 </span>
 </Link>
 </div>
 ) : (
 <>
 <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Models">
 {modelKeys.map((key, index) => {
 const isIsolated = isolatedModel === key;
 const isDimmed = Boolean(activeModel) && activeModel !== key;
 const value = lastRow ? numericValue(lastRow[seriesKey(index)]) : 0;
 const label = modelKeyLabel(key);
 return (
 <button
 key={key}
 type="button"
 aria-pressed={isIsolated}
 title={isIsolated ? `${label} - click to reset` : `${label} - click to isolate`}
 aria-label={`${label}, ${formatMetricValue(value, metricOpt)} ${metricOpt.unit} in latest bucket${isIsolated ? ", isolated" : ""}`}
 onMouseEnter={() => onHoverModel?.(key)}
 onMouseLeave={() => onHoverModel?.(null)}
 onFocus={() => onHoverModel?.(key)}
 onBlur={() => onHoverModel?.(null)}
 onClick={() => onToggleModel?.(key)}
 className={cn(
 "inline-flex max-w-full items-center gap-1.5  border px-1.5 py-0.5 transition-[opacity,color,background-color,border-color] duration-150",
 "focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70",
 isIsolated
 ? "border-brand-500/40 bg-w-10 text-w-90"
 : "border-w-8 bg-surface text-muted hover:text-w-90",
 isDimmed && "opacity-60"
 )}
 >
 <span aria-hidden="true" className="size-2 shrink-0 " style={{ backgroundColor: modelColorForKey(key, index) }} />
 <span className="max-w-[160px] truncate text-[11px]" title={label}>
 {label}
 </span>
 <span className="text-[11px] tabular-nums text-muted">{formatMetricValue(value, metricOpt)}</span>
 </button>
 );
 })}
 </div>

 <div
 tabIndex={0}
 role="img"
 aria-label="Throughput chart. Use left and right arrow keys to inspect buckets."
 onKeyDown={handleKeyDown}
 onMouseEnter={() => setMouseInChart(true)}
 onMouseLeave={() => setMouseInChart(false)}
 onBlur={() => {
 setCursorT(null);
 onHoverModel?.(null);
 }}
 className="relative h-56 w-full focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 sm:h-[440px]"
 >
 <div className="absolute inset-0">
 <ResponsiveContainer width="100%" height="100%">
 <AreaChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
 <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.1} vertical={false} />
 <XAxis
 dataKey="t"
 tickFormatter={(t) => fmtClock(t).slice(0, 5)}
 minTickGap={24}
 tick={AXIS_TICK}
 tickLine={false}
 axisLine={false}
 />
 <YAxis width={52} tickFormatter={(v) => (metric === "reqMin" ? fmtInt(v) : fmtTok(v))} tick={AXIS_TICK} tickLine={false} axisLine={false} />
 <Tooltip
 content={(tooltipProps) => <ThroughputTooltip {...tooltipProps} metricOpt={metricOpt} models={modelKeys} />}
 cursor={{ stroke: "var(--color-border)" }}
 />
 {!mouseInChart && cursorRow?.t ? <ReferenceLine x={cursorRow.t} stroke="var(--color-border)" strokeDasharray="4 4" /> : null}
 {modelKeys.map((key, index) => {
 const color = modelColorForKey(key, index);
 const dimmed = Boolean(activeModel) && activeModel !== key;
 return (
 <Area
 key={key}
 type="monotone"
 dataKey={seriesKey(index)}
 name={modelKeyLabel(key)}
 stackId="1"
 stroke={color}
 fill={color}
 fillOpacity={dimmed ? 0.06 : 0.25}
 strokeOpacity={dimmed ? 0.25 : 1}
 strokeWidth={1.5}
 strokeDasharray={key === OTHER_KEY ? "5 4" : undefined}
 dot={false}
 activeDot={{ r: 3 }}
 isAnimationActive={isAnimationActive}
 animationDuration={300}
 animationEasing="ease-out"
 style={{ transition: "fill-opacity 150ms ease, stroke-opacity 150ms ease" }}
 />
 );
 })}
 </AreaChart>
 </ResponsiveContainer>
 </div>
 </div>
 <div aria-live="polite" className="sr-only">
 {announcement}
 </div>
 <p className="mt-2 text-[11px] leading-relaxed text-faint">
 {metricOpt.hint}
 {filterActive ? " Filtered to the selected account." : ""}
 </p>
 </>
 )}
 </Card>
  );
}

export default ThroughputChart;
