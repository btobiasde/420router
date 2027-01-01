"use client";

import { useEffect, useMemo, useState } from "react";
import Card from "@/shared/components/Card";
import { Skeleton } from "@/shared/components/Loading";
import { fmtInt, fmtMs, fmtPct, modelColorAt, OTHER_COLOR, OTHER_KEY, usePrefersReducedMotion } from "./useLiveUsage";

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function num(value) {
  return isNum(value) ? value : 0;
}

function widthPct(value, max) {
  if (!isNum(value) || !isNum(max) || max <= 0) return 0;
  return Math.min(100, (value / max) * 100);
}

export function LatencyPanel({ latency, isolatedModel, colorIndexByModel }) {
  const reducedMotion = usePrefersReducedMotion();
  const [grown, setGrown] = useState(reducedMotion);

  const global = latency && latency.global ? latency.global : {};
  const count = isNum(global.count) ? global.count : null;
  const ready = Boolean(latency) && count !== null;

  useEffect(() => {
    if (!ready) {
      setGrown(false);
      return undefined;
    }
    if (reducedMotion) {
      setGrown(true);
      return undefined;
    }
    let inner = null;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setGrown(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner !== null) cancelAnimationFrame(inner);
    };
  }, [ready, reducedMotion]);

  const { selection, rows, selectionRankByModel } = useMemo(() => {
    const byModel = latency && Array.isArray(latency.byModel) ? latency.byModel : [];
    const source = byModel
      .map((row, index) => ({ row, serverIndex: index }))
      .filter(({ row }) => row && typeof row.model === "string" && row.model.length > 0 && num(row.count) > 0);
    const hasColorIndex =
      colorIndexByModel && typeof colorIndexByModel === "object" && !Array.isArray(colorIndexByModel) && Object.keys(colorIndexByModel).length > 0;
    const chartIdx = (model) => {
      if (!hasColorIndex) return undefined;
      const idx = colorIndexByModel[model];
      return isNum(idx) ? idx : undefined;
    };
    let selectionEntries;
    if (hasColorIndex) {
      selectionEntries = source
        .filter(({ row }) => {
          const idx = chartIdx(row.model);
          return idx !== undefined && idx < 5;
        })
        .sort((a, b) => chartIdx(a.row.model) - chartIdx(b.row.model))
        .slice(0, 5);
    } else {
      selectionEntries = [...source].sort((a, b) => a.serverIndex - b.serverIndex).slice(0, 5);
    }
    const rankByModel = new Map(selectionEntries.map((entry, index) => [entry.row.model, index]));
    let displayed;
    if (!isolatedModel) {
      displayed = selectionEntries;
    } else if (isolatedModel === OTHER_KEY) {
      const hasIndexed = hasColorIndex && Object.values(colorIndexByModel).some((idx) => isNum(idx) && idx < 5);
      displayed = hasIndexed
        ? source
            .filter(({ row }) => {
              const idx = chartIdx(row.model);
              return idx === undefined || idx >= 5;
            })
            .slice(0, 5)
        : [];
    } else {
      displayed = source.filter(({ row }) => row.model === isolatedModel).slice(0, 5);
    }
    return {
      selection: selectionEntries.map((entry) => entry.row),
      rows: displayed.map((entry) => entry.row),
      selectionRankByModel: rankByModel,
    };
  }, [latency, isolatedModel, colorIndexByModel]);

  const maxP90 = selection.reduce((max, row) => Math.max(max, num(row.ttftP90)), 0);
  const hasTimings = isNum(global.ttftP50) || isNum(global.totalP90);

  function colorFor(model, rank) {
    const idx = colorIndexByModel && typeof colorIndexByModel === "object" ? colorIndexByModel[model] : undefined;
    if (isNum(idx)) return modelColorAt(idx);
    return isNum(rank) ? modelColorAt(rank) : OTHER_COLOR;
  }

  if (!latency || count === null) {
    return (
      <Card title="Latency" subtitle="Completed requests, last window" icon="speed" className="flex h-full min-w-0 flex-col">
        <div role="status" aria-busy="true" aria-label="Loading latency data" className="space-y-4">
          <div className="grid grid-cols-4 gap-2 bg-w-10 px-3 py-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="min-w-0 space-y-1.5">
                <Skeleton className="h-2.5 w-10 max-w-full motion-reduce:animate-none" />
                <Skeleton className="h-4 w-12 max-w-full motion-reduce:animate-none" />
              </div>
            ))}
          </div>
          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <Skeleton className="h-2.5 w-14 motion-reduce:animate-none" />
              <div className="flex items-center gap-3">
                <Skeleton className="h-2.5 w-8 motion-reduce:animate-none" />
                <Skeleton className="h-2.5 w-8 motion-reduce:animate-none" />
              </div>
            </div>
            <div className="space-y-3.5">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-2 w-2 shrink-0 motion-reduce:animate-none" />
                    <Skeleton className="h-3 w-28 max-w-full motion-reduce:animate-none" />
                    <Skeleton className="ml-auto h-3 w-10 shrink-0 motion-reduce:animate-none" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-1.5 flex-1 motion-reduce:animate-none" />
                    <Skeleton className="h-3 w-14 shrink-0 motion-reduce:animate-none" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-1.5 flex-1 motion-reduce:animate-none" />
                    <Skeleton className="h-3 w-14 shrink-0 motion-reduce:animate-none" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Card>
    );
  }

  if (!count || !hasTimings) {
    return (
      <Card title="Latency" subtitle="Completed requests, last window" icon="speed" className="flex h-full min-w-0 flex-col">
        <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center">
          <span className="material-symbols-outlined text-[28px] text-foreground" aria-hidden="true">
            speed
          </span>
          <p className="text-[13px] font-medium text-w-90">No latency samples yet.</p>
          <p className="text-xs leading-relaxed text-muted">Completed requests in this window will show TTFT, router and total timings here.</p>
        </div>
      </Card>
    );
  }

  const retriedTitle =
    isNum(global.retried) && count > 0
      ? `${fmtInt(global.retried)} of ${fmtInt(count)} completed requests were retried (${fmtPct(global.retried / count, 1)})`
      : "Requests that were retried in this window";

  const tiles = [
    {
      label: "TTFT p50",
      value: fmtMs(global.ttftP50),
      title: `Median time to first token across ${fmtInt(count)} completed requests`,
      warn: isNum(global.ttftP50) && global.ttftP50 > 2000,
    },
    {
      label: "Router p50",
      value: fmtMs(global.routerP50),
      title: "Median router processing time",
      warn: false,
    },
    {
      label: "Total p90",
      value: fmtMs(global.totalP90),
      title: "90th percentile total request duration",
      warn: false,
    },
    {
      label: "Retries",
      value: fmtInt(global.retried),
      title: retriedTitle,
      warn: false,
    },
  ];

  return (
    <Card title="Latency" subtitle="Completed requests, last window" icon="speed" className="flex h-full min-w-0 flex-col">
      <div className="grid grid-cols-4 gap-2 bg-w-10 px-3 py-2.5">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            tabIndex={0}
            title={tile.title}
            aria-label={`${tile.label}: ${tile.value}${tile.warn ? ", warning, above 2000 ms" : ""}`}
            className="min-w-0 focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
          >
            <div className="truncate font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{tile.label}</div>
            <div className={`mt-0.5 truncate text-[13px] font-medium tabular-nums ${tile.warn ? "text-warning" : "text-w-90"}`}>
              {tile.value}
              {tile.warn ? <span className="sr-only">, warning, above 2000 ms</span> : null}
            </div>
          </div>
        ))}
      </div>

      {rows.length > 0 ? (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">By model</span>
            <span className="flex items-center gap-3 text-[10px] uppercase tracking-wide text-muted">
              <span className="flex items-center gap-1">
                <span aria-hidden="true" className="h-1.5 w-3.5 bg-foreground opacity-55" />
                p50
              </span>
              <span className="flex items-center gap-1">
                <span aria-hidden="true" className="h-1.5 w-3.5 bg-foreground" />
                p90
              </span>
            </span>
          </div>
          <div className="space-y-3.5">
            {rows.map((row) => {
              const color = colorFor(row.model, selectionRankByModel.get(row.model));
              const p50Warn = isNum(row.ttftP50) && row.ttftP50 > 2000;
              const barTitle = `${row.model} - TTFT p50 ${fmtMs(row.ttftP50)} - TTFT p90 ${fmtMs(row.ttftP90)} - Router p50 ${fmtMs(row.routerP50)} - Total p90 ${fmtMs(row.totalP90)} - ${fmtInt(row.count)} completed requests`;
              const barAriaLabel = `${isNum(row.ttftP50) ? `TTFT p50 for ${row.model} is ${fmtMs(row.ttftP50)}` : `TTFT p50 for ${row.model} has no data`}, ${isNum(row.ttftP90) ? `p90 ${fmtMs(row.ttftP90)}` : `p90 for ${row.model} has no data`}, router p50 ${fmtMs(row.routerP50)}, wait total ${fmtMs(row.waitTotal)}, ${fmtInt(row.retried)} retried${p50Warn ? ", warning, above 2000 ms" : ""}`;
              const showFill = grown || reducedMotion;
              return (
                <div key={row.model} className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-2 w-2 shrink-0 " style={{ backgroundColor: color }} />
                    <span title={row.model} className="min-w-0 flex-1 truncate text-[12px] font-medium text-w-90">
                      {row.model}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted">{isNum(row.count) ? `${fmtInt(row.count)} req` : "-"}</span>
                  </div>
                  <div className="mt-0.5 truncate pl-4 text-[11px] tabular-nums text-muted">
                    router {fmtMs(row.routerP50)} - wait {fmtMs(row.waitTotal)} - {fmtInt(row.retried)} retried
                  </div>
                  <div
                    role="img"
                    tabIndex={0}
                    aria-label={barAriaLabel}
                    title={barTitle}
                    className="mt-1.5 space-y-1 focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                  >
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 min-w-0 flex-1 overflow-hidden bg-w-10">
                        <div
                          className="h-full transition-[width] duration-300 ease-out motion-reduce:transition-none"
                          style={{
                            width: `${showFill ? widthPct(row.ttftP50, maxP90) : 0}%`,
                            minWidth: isNum(row.ttftP50) && row.ttftP50 > 0 ? 3 : 0,
                            backgroundColor: color,
                            opacity: 0.55,
                          }}
                        />
                      </div>
                      <span className={`w-14 shrink-0 text-right text-[11px] tabular-nums ${p50Warn ? "font-medium text-warning" : "text-muted"}`}>
                        {fmtMs(row.ttftP50)}
                        {p50Warn ? <span className="sr-only"> slow</span> : null}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 min-w-0 flex-1 overflow-hidden bg-w-10">
                        <div
                          className="h-full transition-[width] duration-300 ease-out motion-reduce:transition-none"
                          style={{
                            width: `${showFill ? widthPct(row.ttftP90, maxP90) : 0}%`,
                            minWidth: isNum(row.ttftP90) && row.ttftP90 > 0 ? 3 : 0,
                            backgroundColor: color,
                            opacity: 1,
                          }}
                        />
                      </div>
                      <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted">{fmtMs(row.ttftP90)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-1.5 px-4 py-8 text-center">
          <span className="material-symbols-outlined text-[28px] text-foreground" aria-hidden="true">
            speed
          </span>
          <p className="text-[13px] font-medium text-w-90">{isolatedModel ? "No samples for this model in this window." : "No per-model samples in this window."}</p>
          <p className="text-xs leading-relaxed text-muted">
            {isolatedModel
              ? "Completed requests for this model in this window will show TTFT, router and total timings here."
              : "Completed requests in this window will show TTFT, router and total timings here."}
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-w-8-subtle pt-3 text-[11px] text-muted">
        <span>
          Wait total <span className="font-medium tabular-nums text-w-90">{fmtMs(global.waitTotal)}</span>
        </span>
        <span className="tabular-nums text-muted">{fmtInt(count)} completed</span>
      </div>
    </Card>
  );
}

export default LatencyPanel;
