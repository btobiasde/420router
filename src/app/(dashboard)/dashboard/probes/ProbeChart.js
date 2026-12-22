"use client";

import { useMemo, useState } from "react";
import { cn } from "@/shared/utils/cn";
import {
  MAX_LINES,
  fmtAxis,
  fmtDayClock,
  fmtTps,
  isNum,
  lineColors,
  niceMax,
  selectedLines,
  seriesKey,
  seriesLabel,
  toggleLine,
} from "./probeHelpers";

const CHART_HEIGHT = 180;

export default function ProbeChart({ accounts, windowKey, showTask }) {
  const [hover, setHover] = useState(null);
  const [picked, setPicked] = useState(null);
  const all = useMemo(() => (accounts || []).map((a) => ({ ...a, key: seriesKey(a.taskId, a.connectionId), label: seriesLabel(a, showTask) })), [accounts, showTask]);
  const keys = useMemo(() => all.map((a) => a.key), [all]);
  const selected = useMemo(() => selectedLines(keys, picked), [keys, picked]);
  const colors = useMemo(() => lineColors(keys, selected), [keys, selected]);
  const list = useMemo(() => all.filter((a) => selected.includes(a.key)), [all, selected]);

  const times = useMemo(() => {
    const seen = new Set();
    for (const a of list) {
      for (const p of a.series?.[windowKey] || []) if (p?.t) seen.add(p.t);
    }
    return [...seen].sort();
  }, [list, windowKey]);

  const series = useMemo(() => list.map((a) => {
    const byT = new Map((a.series?.[windowKey] || []).map((p) => [p.t, p]));
    const points = times.map((t) => byT.get(t) || null);
    return {
      key: a.key,
      label: a.label,
      color: colors[a.key],
      points,
      hasValue: points.some((p) => p && isNum(p.tpsMedian)),
    };
  }), [list, times, windowKey, colors]);

  const count = times.length;
  const max = Math.max(1, ...series.flatMap((s) => s.points.map((p) => (p && isNum(p.tpsMedian) ? p.tpsMedian : 0))));
  const yMax = niceMax(max);
  const ticks = [yMax, yMax * 0.75, yMax * 0.5, yMax * 0.25, 0];
  const xAt = (i) => ((i + 0.5) / Math.max(1, count)) * 100;
  const yAt = (v) => 100 - Math.min(100, Math.max(0, (v / yMax) * 100));
  const visible = series.filter((s) => s.hasValue);

  const hoverIndex = hover !== null && hover >= 0 && hover < count ? hover : null;
  const hoverTime = hoverIndex !== null ? times[hoverIndex] : null;
  const hoverValues = hoverIndex !== null
    ? series.map((s) => ({ ...s, value: s.points[hoverIndex]?.tpsMedian ?? null }))
    : [];
  const announcement = hoverTime
    ? `${fmtDayClock(hoverTime)}: ${hoverValues.map((s) => `${s.label} ${fmtTps(s.value)}`).join(", ")}`
    : "";

  function moveHover(next) {
    if (!count) return;
    setHover(Math.max(0, Math.min(count - 1, next)));
  }

  function handleMove(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !count) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setHover(Math.min(count - 1, Math.floor(ratio * count)));
  }

  function handleKeyDown(event) {
    if (!count) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveHover(hover === null ? count - 1 : hover + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveHover(hover === null ? 0 : hover - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveHover(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveHover(count - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setHover(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
        <span>Median tok/s - {windowKey === "day" ? "24 hours, 5-minute steps" : "7 days, 15-minute steps"}</span>
        <span className="text-w-70">max {fmtTps(max)}</span>
      </div>
      {all.length ? (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 pb-2 font-mono text-[11px]" role="group" aria-label="Legend, select lines to show">
          {all.map((s) => {
            const on = selected.includes(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={on}
                onClick={() => setPicked(toggleLine(selected, s.key))}
                className={cn(
                  "inline-flex max-w-full items-center gap-1.5 px-1.5 py-0.5 hover:bg-w-5 focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-w-70",
                  on ? "text-w-90" : "text-faint"
                )}
              >
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-none border", on ? "border-transparent" : "border-w-40")} style={on ? { backgroundColor: colors[s.key] } : undefined} />
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
          {all.length > MAX_LINES ? <span className="px-1.5 text-faint">{selected.length} of {all.length} shown, up to {MAX_LINES}</span> : null}
        </div>
      ) : null}
      <div className="relative flex gap-2">
        <div
          className="flex w-9 shrink-0 flex-col justify-between text-right font-mono text-[10px] leading-none text-w-70"
          style={{ height: CHART_HEIGHT }}
          aria-hidden="true"
        >
          {ticks.map((t, i) => <span key={i}>{fmtAxis(t)}</span>)}
        </div>
        <div
          className="relative min-w-0 flex-1 border border-w-10 bg-background"
          style={{ height: CHART_HEIGHT }}
          onMouseMove={handleMove}
          onMouseLeave={() => setHover(null)}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (hover === null && count) setHover(count - 1); }}
          onBlur={() => setHover(null)}
          tabIndex={0}
          role="img"
          aria-label={`Median output tokens per second over ${windowKey === "day" ? "the last 24 hours in 5-minute steps" : "the last 7 days in 15-minute steps"}. Use left and right arrow keys to inspect times.`}
        >
          <svg className="h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {[0, 25, 50, 75, 100].map((y) => (
              <line key={y} x1="0" x2="100" y1={y} y2={y} stroke="currentColor" strokeOpacity={y === 0 || y === 100 ? "0.14" : "0.08"} strokeWidth="0.4" vectorEffect="non-scaling-stroke" />
            ))}
            {visible.map((s) => {
              let path = "";
              let open = false;
              const dots = [];
              s.points.forEach((p, i) => {
                if (!p || !isNum(p.tpsMedian)) { open = false; return; }
                const x = xAt(i);
                const y = yAt(p.tpsMedian);
                path += `${open ? "L" : "M"}${x.toFixed(3)},${y.toFixed(3)}`;
                open = true;
                const prev = i > 0 ? s.points[i - 1] : null;
                const next = i < s.points.length - 1 ? s.points[i + 1] : null;
                if (!(prev && isNum(prev.tpsMedian)) && !(next && isNum(next.tpsMedian))) {
                  dots.push(`M${x.toFixed(3)},${y.toFixed(3)}L${(x + 0.01).toFixed(3)},${y.toFixed(3)}`);
                }
              });
              return (
                <g key={s.key}>
                  {path ? (
                    <path d={path} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  ) : null}
                  {dots.map((d, i) => (
                    <path key={i} d={d} fill="none" stroke={s.color} strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  ))}
                </g>
              );
            })}
            {hoverIndex !== null ? (
              <line x1={xAt(hoverIndex)} x2={xAt(hoverIndex)} y1="0" y2="100" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            ) : null}
          </svg>
          {!visible.length ? (
            <div className="absolute inset-0 flex items-center justify-center font-mono text-[11px] text-w-70">{selected.length ? "No probes in this window" : "Select a line in the legend"}</div>
          ) : null}
        </div>
      </div>
      <div className="flex items-center justify-between pt-1.5 font-mono text-[11px] text-w-70">
        <span>{times.length ? fmtDayClock(times[0]) : "-"}</span>
        <span>{times.length ? fmtDayClock(times[times.length - 1]) : "-"}</span>
      </div>
      <div className="flex min-h-[20px] flex-wrap items-center gap-x-3 gap-y-1 pt-1 font-mono text-[11px] text-w-70">
        {hoverTime ? (
          <>
            <span className="text-foreground">{fmtDayClock(hoverTime)}</span>
            {hoverValues.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-none" style={{ backgroundColor: s.color }} />
                <span className="text-muted">{s.label}</span>
                <span className="text-foreground">{fmtTps(s.value)}</span>
              </span>
            ))}
          </>
        ) : null}
      </div>
      <div aria-live="polite" className="sr-only">{announcement}</div>
    </div>
  );
}
