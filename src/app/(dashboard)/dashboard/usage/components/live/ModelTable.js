"use client";

import { useMemo, useState } from "react";
import Card from "@/shared/components/Card";
import { Skeleton } from "@/shared/components/Loading";
import useProviderNames from "@/shared/hooks/useProviderNames";
import { fmtInt, fmtMoney, fmtMs, fmtPct, fmtTok, modelColorAt, providerDisplayName, sortNum, usePrefersReducedMotion } from "./useLiveUsage";

const COLUMNS = [
  { key: "outTokS", label: "Output tok/s", hint: "Output tokens per second over the window" },
  { key: "medianTps", label: "Speed", hint: "Tokens per second while writing a response" },
  { key: "ttftP50Ms", label: "Start", hint: "Time to first token" },
  { key: "reqMin", label: "Req/min", hint: "Completed requests per minute" },
  { key: "errors", label: "Errors" },
  { key: "costEst", label: "Cost est." },
];

const SKELETON_ROWS = [
  ["w-36", "w-14", "w-12", "w-16", "w-12", "w-10", "w-12", "w-12"],
  ["w-28", "w-16", "w-10", "w-14", "w-14", "w-8", "w-10", "w-12"],
  ["w-40", "w-12", "w-14", "w-12", "w-10", "w-12", "w-14", "w-12"],
  ["w-24", "w-14", "w-12", "w-16", "w-12", "w-10", "w-12", "w-12"],
  ["w-32", "w-10", "w-16", "w-12", "w-14", "w-8", "w-10", "w-12"],
];

export function ModelTable({ byModel, isolatedModel = null, hoveredModel = null, onHoverModel, onToggleModel, minutes = 60 }) {
  const [sortKey, setSortKey] = useState("outTokS");
  const [sortDir, setSortDir] = useState("desc");
  const reducedMotion = usePrefersReducedMotion();
  const providerName = useProviderNames();

  const cleaned = useMemo(() => {
    if (!Array.isArray(byModel)) return null;
    return byModel.filter((row) => row && typeof row.model === "string" && row.model);
  }, [byModel]);

  const rankByModel = useMemo(() => {
    const map = new Map();
    if (cleaned) {
      cleaned.forEach((row, index) => {
        if (!map.has(row.model)) map.set(row.model, index);
      });
    }
    return map;
  }, [cleaned]);

  const rowKeyByRow = useMemo(() => {
    const map = new Map();
    const counts = new Map();
    if (cleaned) {
      cleaned.forEach((row) => {
        const occurrence = counts.get(row.model) || 0;
        counts.set(row.model, occurrence + 1);
        map.set(row, occurrence === 0 ? row.model : `${row.model}:${occurrence}`);
      });
    }
    return map;
  }, [cleaned]);

  const sorted = useMemo(() => {
    if (!cleaned) return [];
    return [...cleaned].sort((a, b) => {
      const av = a ? a[sortKey] : null;
      const bv = b ? b[sortKey] : null;
      const aMissing = av === null || av === undefined || (typeof av === "number" && !Number.isFinite(av));
      const bMissing = bv === null || bv === undefined || (typeof bv === "number" && !Number.isFinite(bv));
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      const diff = sortNum(av, bv);
      return sortDir === "asc" ? diff : -diff;
    });
  }, [cleaned, sortKey, sortDir]);

  const { visible, isolatedPinned } = useMemo(() => {
    const top = sorted.slice(0, 12);
    if (isolatedModel && !top.some((r) => r.model === isolatedModel)) {
      const iso = sorted.find((r) => r.model === isolatedModel);
      if (iso) return { visible: [...top.slice(0, 11), iso], isolatedPinned: true };
    }
    return { visible: top, isolatedPinned: false };
  }, [sorted, isolatedModel]);

  const handleSort = (key) => {
    if (key === sortKey) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const notifyHover = (model) => {
    if (typeof onHoverModel === "function") onHoverModel(model);
  };

  const toggleModel = (model) => {
    if (typeof onToggleModel === "function") onToggleModel(model);
  };

  const minutesLabel = minutes ?? 60;
  const subtitle = `Last ${minutesLabel} minutes`;
  const captionText = `Per model usage in the last ${minutesLabel} minutes`;

  if (!cleaned) {
    return (
      <Card title="Per model" subtitle={subtitle} padding="md" className="min-w-0" aria-busy="true">
        <div role="status" aria-label="Loading model usage">
          <span className="sr-only">Loading model usage</span>
          <div className="hidden sm:block" aria-hidden="true">
            {SKELETON_ROWS.map((widths, rowIndex) => (
              <div key={rowIndex} className="flex items-center gap-4 border-b border-w-8-subtle px-2 py-3 last:border-b-0">
                <Skeleton className={`h-3.5 ${widths[0]}`} />
                <Skeleton className={`ml-auto h-3.5 ${widths[1]}`} />
                <Skeleton className={`h-3.5 ${widths[2]}`} />
                <Skeleton className={`h-3.5 ${widths[3]}`} />
                <Skeleton className={`h-3.5 ${widths[4]}`} />
                <Skeleton className={`h-3.5 ${widths[5]}`} />
                <Skeleton className={`h-3.5 ${widths[6]}`} />
                <Skeleton className={`h-3.5 ${widths[7]}`} />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:hidden" aria-hidden="true">
            {SKELETON_ROWS.slice(0, 4).map((widths, rowIndex) => (
              <div key={rowIndex} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <Skeleton className={`h-3.5 ${widths[0]}`} />
                <Skeleton className="h-5 w-14" />
              </div>
            ))}
          </div>
        </div>
      </Card>
    );
  }

  if (sorted.length === 0) {
    return (
      <Card title="Per model" subtitle={subtitle} padding="md" className="min-w-0">
        <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center">
          <span className="material-symbols-outlined text-[28px] text-foreground" aria-hidden="true">
            insights
          </span>
          <p className="text-[13px] font-medium text-w-90">No model usage yet in this window.</p>
          <p className="text-xs text-muted">Completed requests in the selected window appear here in real time.</p>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Per model" subtitle={subtitle} padding="md" className="min-w-0">
      <div className="hidden overflow-x-auto scroll-thin-x sm:block">
        <table className="w-full text-[13px]" aria-label="Model usage">
          <caption className="sr-only">{captionText}</caption>
          <thead>
            <tr className="border-b border-w-8-subtle">
              <th scope="col" className="px-2 py-2 text-left align-bottom font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
                Model
              </th>
              {COLUMNS.map((col) => {
                const active = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    title={col.hint}
                    className="whitespace-nowrap px-2 py-2 text-right align-bottom font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label"
                  >
                    <button
                      type="button"
                      aria-label={`Sort by ${col.label}`}
                      onClick={() => handleSort(col.key)}
                      className={`inline-flex items-center gap-1 px-1 py-0.5 -mr-1 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 ${active ? "text-w-90" : "text-muted hover:text-w-90"}`}
                    >
                      {col.label}
                      {active ? (
                        <span className="material-symbols-outlined text-muted" style={{ fontSize: 12 }} aria-hidden="true">
                          {sortDir === "asc" ? "arrow_upward" : "arrow_downward"}
                        </span>
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-w-5">
            {visible.map((row) => {
              const rank = rankByModel.has(row.model) ? rankByModel.get(row.model) : 0;
              const color = modelColorAt(rank);
              const isIsolated = isolatedModel === row.model;
              const isDimmed = Boolean(isolatedModel) && !isIsolated;
              const isHovered = hoveredModel === row.model;
              const share = Math.min(100, Math.max(0, typeof row.shareOutPct === "number" && Number.isFinite(row.shareOutPct) ? row.shareOutPct : 0));
              const sublineParts = [];
              if (row.provider) sublineParts.push(providerDisplayName(row.provider, providerName));
              if (row.sessions > 0) sublineParts.push(`${fmtInt(row.sessions)} sessions`);
              if (row.inFlight > 0) sublineParts.push(`${fmtInt(row.inFlight)} in flight`);
              const subline = sublineParts.join(" · ");
              const errorClass = row.errors > 0 ? (row.errorRate >= 0.1 ? "font-medium text-danger" : "font-medium text-warning") : "text-muted";
              const ariaLabel = `Isolate ${row.model}${subline ? `, ${subline}` : ""}${isIsolated ? ", isolated - select to clear" : ""}`;
              return (
                <tr
                  key={rowKeyByRow.get(row) ?? row.model}
                  onMouseEnter={() => notifyHover(row.model)}
                  onMouseLeave={() => notifyHover(null)}
                  className={`transition-[background-color,opacity] duration-120 motion-reduce:transition-none ${isHovered ? "bg-w-10" : isIsolated ? "bg-w-5" : "hover:bg-w-5"} ${isDimmed ? "opacity-40" : "opacity-100"}`}
                >
                  <td className="p-0">
                    <button
                      type="button"
                      aria-pressed={isIsolated}
                      aria-label={ariaLabel}
                      title={row.model}
                      onClick={() => toggleModel(row.model)}
                      onFocus={() => notifyHover(row.model)}
                      onBlur={(event) => {
                        if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) notifyHover(null);
                      }}
                      className="flex w-full min-w-0 cursor-pointer items-center gap-2 px-2 py-2.5 text-left focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                    >
                      <span className="h-2 w-2 shrink-0 " style={{ backgroundColor: color }} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className={`block max-w-[260px] truncate text-[13px] font-medium ${isIsolated ? "text-foreground" : "text-w-90"}`} title={row.model}>
                          {row.model}
                        </span>
                        {subline ? <span className="block truncate text-[11px] text-muted">{subline}</span> : null}
                        <span className="mt-1 flex items-center gap-2" title={`${fmtPct(share / 100, 1)} of output tokens`}>
                          <span className="h-1 min-w-0 flex-1 overflow-hidden bg-w-10" aria-hidden="true">
                            <span className="block h-full transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${share}%`, backgroundColor: color }} />
                          </span>
                          <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-muted" aria-hidden="true">{fmtPct(share / 100, 0)}</span>
                        </span>
                      </span>
                    </button>
                  </td>
                  <td
                    className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums"
                    title={`Output throughput ${fmtTok(row.outTokS)} tok/s - ${fmtTok(row.outTokMin)} tok/min window average`}
                  >
                    <span key={`${row.model}:${Math.round(row.outTokS || 0)}`} className={`${reducedMotion ? "" : "fade-in"} font-medium text-w-90`}>
                      {fmtTok(row.outTokS)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90" title={`Speed while writing: median ${fmtTok(row.medianTps)} tok/s per request`}>
                    {fmtTok(row.medianTps)}
                  </td>
                  <td
                    className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90"
                    title={`Start: time to first token p50 ${fmtMs(row.ttftP50Ms)} - router p50 ${fmtMs(row.routerP50Ms)} - total p90 ${fmtMs(row.totalP90Ms)}`}
                  >
                    <span className="block">{fmtMs(row.ttftP50Ms)}</span>
                    <span className="block text-[11px] text-muted">router {fmtMs(row.routerP50Ms)}</span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90" title={`${fmtInt(row.requests)} requests in window`}>
                    {fmtTok(row.reqMin)}
                  </td>
                  <td className={`whitespace-nowrap px-2 py-2.5 text-right tabular-nums ${errorClass}`} title={`${fmtInt(row.errors)} errors - ${fmtPct(row.errorRate, 1)} error rate`}>
                    {fmtInt(row.errors)}
                  </td>
                  <td
                    className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90"
                    title={row.costEst === null || row.costEst === undefined ? "No pricing data for this model" : `Estimated cost ${fmtMoney(row.costEst)} in window`}
                  >
                    {fmtMoney(row.costEst)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-2 sm:hidden">
        {visible.map((row) => {
          const rank = rankByModel.has(row.model) ? rankByModel.get(row.model) : 0;
          const color = modelColorAt(rank);
          const isIsolated = isolatedModel === row.model;
          const isDimmed = Boolean(isolatedModel) && !isIsolated;
          const isHovered = hoveredModel === row.model;
          const share = Math.min(100, Math.max(0, typeof row.shareOutPct === "number" && Number.isFinite(row.shareOutPct) ? row.shareOutPct : 0));
          const parts = [];
          if (row.provider) parts.push(providerDisplayName(row.provider, providerName));
          parts.push(`${fmtTok(row.reqMin)} req/min`, `${fmtPct(share / 100, 0)} share`, `Start ${fmtMs(row.ttftP50Ms)}`);
          if (Number.isFinite(row.medianTps) && row.medianTps > 0) parts.push(`Speed ${fmtTok(row.medianTps)} tok/s p50`);
          if (row.sessions > 0) parts.push(`${fmtInt(row.sessions)} sessions`);
          if (row.inFlight > 0) parts.push(`${fmtInt(row.inFlight)} in flight`);
          if (row.errors > 0) parts.push(`${fmtInt(row.errors)} errors`);
          const hasCost = row.costEst !== null && row.costEst !== undefined && Number.isFinite(row.costEst);
          if (hasCost) parts.push(`${fmtMoney(row.costEst)} est.`);
          const ariaLabel = `${row.model}, output throughput ${fmtTok(row.outTokS)} tok/s${Number.isFinite(row.medianTps) && row.medianTps > 0 ? `, median generation speed ${fmtTok(row.medianTps)} tok/s` : ""}, ${parts.join(", ")}${isIsolated ? ", isolated - select to clear" : " - select to isolate"}`;
          return (
            <button
              key={rowKeyByRow.get(row) ?? row.model}
              type="button"
              aria-pressed={isIsolated}
              aria-label={ariaLabel}
              onClick={() => toggleModel(row.model)}
              onMouseEnter={() => notifyHover(row.model)}
              onMouseLeave={() => notifyHover(null)}
              onFocus={() => notifyHover(row.model)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) notifyHover(null);
              }}
              className={`flex w-full items-center justify-between gap-3 bg-w-10 px-3 py-2.5 text-left transition-[background-color,opacity] duration-120 motion-reduce:transition-none focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 active:opacity-80 ${isHovered ? "bg-w-10" : isIsolated ? "bg-w-10" : "hover:bg-w-10"} ${isDimmed ? "opacity-40" : "opacity-100"}`}
            >
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 shrink-0 " style={{ backgroundColor: color }} aria-hidden="true" />
                  <span className={`truncate text-[13px] font-medium ${isIsolated ? "text-foreground" : "text-w-90"}`} title={row.model}>
                    {row.model}
                  </span>
                </span>
                <span className="mt-0.5 block pl-4 text-[11px] leading-relaxed text-muted">
                  <span className="block truncate">{parts.join(" · ")}</span>
                  {row.errors > 0 ? (
                    <span className={`block ${row.errorRate >= 0.1 ? "font-medium text-danger" : "font-medium text-warning"}`}>
                      {fmtInt(row.errors)} errors ({fmtPct(row.errorRate, 1)})
                    </span>
                  ) : null}
                </span>
                <span className="mt-1.5 block h-1 w-full overflow-hidden bg-w-10" aria-hidden="true">
                  <span className="block h-full transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${share}%`, backgroundColor: color }} />
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="text-lg font-medium tabular-nums text-w-90">{fmtTok(row.outTokS)}</span>
                <span className="text-[11px] text-muted"> tok/s</span>
              </span>
            </button>
          );
        })}
      </div>

      {sorted.length > 12 || isolatedPinned ? (
        <p className="mt-2 text-[11px] text-muted">
          {isolatedPinned ? "Isolated model pinned" : `Showing top 12 of ${fmtInt(sorted.length)} models`}
        </p>
      ) : null}
    </Card>
  );
}

export default ModelTable;
