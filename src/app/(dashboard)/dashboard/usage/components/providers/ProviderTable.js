"use client";

import { Fragment, useMemo, useState } from "react";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import { cn } from "@/shared/utils/cn";
import { fmtCost, fmtDurationAgo, fmtInt, fmtPct, seriesColor } from "./format";

const SPARK_W = 96;
const SPARK_H = 22;
const SHARE_BAR_H = "h-[2px]";

function Sparkline({ values, color }) {
  const points = useMemo(() => {
    const arr = (Array.isArray(values) ? values : []).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
    if (!arr.length) return "";
    const max = Math.max(...arr);
    if (max <= 0) return "";
    return arr.map((v, i) => {
      const x = arr.length === 1 ? SPARK_W / 2 : (i / (arr.length - 1)) * SPARK_W;
      const y = SPARK_H - (v / max) * SPARK_H;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
  }, [values]);
  if (!points) return <span className="inline-block text-faint">-</span>;
  return (
    <svg width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" aria-hidden="true" className="shrink-0">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function ShareBar({ share, color }) {
  const pct = Math.max(0, Math.min(1, Number(share) || 0)) * 100;
  return (
    <span className="block h-[2px] w-full bg-w-8" aria-hidden="true">
      <span className={cn("block", SHARE_BAR_H)} style={{ width: `${pct}%`, backgroundColor: color }} />
    </span>
  );
}

function NumCell({ children, className }) {
  return <td className={cn("px-4 py-2.5 text-right font-mono text-[12px] text-w-90 tabular-nums", className)}>{children}</td>;
}

export default function ProviderTable({ providers, connectionId, onSelectProvider, onSelectAccount, nowMs }) {
  const [expanded, setExpanded] = useState(() => new Set());

  const toggle = (id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const colorByProvider = useMemo(() => {
    const map = {};
    providers.forEach((p, i) => { map[p.id] = seriesColor(i); });
    return map;
  }, [providers]);

  if (!providers.length) {
    return (
      <Card padding="none" title="Providers">
        <EmptyState icon="hub" title="No providers" description="No provider usage recorded for this period." />
      </Card>
    );
  }

  return (
    <Card title="Providers" padding="none">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse">
          <thead>
            <tr className="border-b border-w-10 bg-w-5">
              <th className="w-8 px-2" aria-label="Expand" />
              <th className="h-9 px-4 text-left font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Provider</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Requests</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Tokens In</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Tokens Out</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Cached</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Cost</th>
              <th className="h-9 px-4 text-left font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Share</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Trend</th>
              <th className="h-9 px-4 text-right font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label">Last Used</th>
            </tr>
          </thead>
          <tbody>
            {providers.map((p) => {
              const isOpen = expanded.has(p.id);
              const color = colorByProvider[p.id];
              const spark = (p.sparkline || []).map((s) => s.tokens);
              const conns = p.connections || [];
              const hasConns = conns.length > 0;
              return (
                <Fragment key={p.id}>
                  <tr className="border-b border-w-5 transition-[background-color] duration-150 ease-terminal hover:bg-w-2">
                    <td className="px-2 text-center">
                      <button
                        type="button"
                        onClick={() => hasConns && toggle(p.id)}
                        aria-expanded={isOpen}
                        aria-label={hasConns ? (isOpen ? "Collapse accounts" : "Expand accounts") : "No accounts"}
                        disabled={!hasConns}
                        className={cn(
                          "inline-flex size-6 items-center justify-center text-w-70 transition-[background-color,color,transform] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground disabled:opacity-30",
                          isOpen && "rotate-90"
                        )}
                      >
                        <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => onSelectProvider && onSelectProvider(p.id)}
                        className="flex items-center gap-2 text-left text-[13px] font-medium text-foreground hover:underline"
                      >
                        <span className="size-2 shrink-0" style={{ backgroundColor: color }} />
                        <span className="truncate">{p.displayName}</span>
                      </button>
                    </td>
                    <NumCell>{fmtInt(p.requests)}</NumCell>
                    <NumCell className="text-w-70">{fmtInt(p.promptTokens)}</NumCell>
                    <NumCell className="text-w-70">{fmtInt(p.completionTokens)}</NumCell>
                    <NumCell className="text-w-70">{fmtInt(p.cachedTokens)}</NumCell>
                    <NumCell>{fmtCost(p.cost)}</NumCell>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-12 shrink-0 text-right font-mono text-[12px] text-w-90 tabular-nums">{fmtPct(p.share)}</span>
                        <ShareBar share={p.share} color={color} />
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Sparkline values={spark} color={color} />
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[11px] text-w-70">{fmtDurationAgo(p.lastUsedAt, nowMs)}</td>
                  </tr>
                  {isOpen && conns.map((c) => {
                    const active = connectionId === c.id;
                    return (
                      <tr
                        key={c.id}
                        className={cn(
                          "border-b border-w-5 bg-w-2 transition-[background-color] duration-150 ease-terminal hover:bg-w-5",
                          active && "bg-highlight-soft"
                        )}
                      >
                        <td />
                        <td className="px-4 py-2 pl-9">
                          <button
                            type="button"
                            onClick={() => onSelectAccount && onSelectAccount(c.id)}
                            className="flex items-center gap-2 text-left text-[13px] text-w-90 hover:text-foreground"
                            aria-pressed={active}
                          >
                            <span className={cn("font-mono text-[10px] uppercase tracking-[0.02em]", active ? "text-highlight" : "text-faint")}>
                              {active ? "Filtered" : "Account"}
                            </span>
                            <span className="truncate">{c.name}</span>
                          </button>
                        </td>
                        <NumCell>{fmtInt(c.requests)}</NumCell>
                        <NumCell className="text-w-70">{fmtInt(c.promptTokens)}</NumCell>
                        <NumCell className="text-w-70">{fmtInt(c.completionTokens)}</NumCell>
                        <NumCell className="text-w-70">{fmtInt(c.cachedTokens)}</NumCell>
                        <NumCell>{fmtCost(c.cost)}</NumCell>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-2">
                            <span className="w-12 shrink-0 text-right font-mono text-[12px] text-w-70 tabular-nums">{fmtPct(c.share)}</span>
                            <ShareBar share={c.share} color={color} />
                          </div>
                        </td>
                        <td />
                        <td className="px-4 py-2 text-right font-mono text-[11px] text-w-70">{fmtDurationAgo(c.lastUsedAt, nowMs)}</td>
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
