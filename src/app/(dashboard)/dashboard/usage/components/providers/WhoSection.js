"use client";

import { useMemo, useState } from "react";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import Pagination from "@/shared/components/Pagination";
import { cn } from "@/shared/utils/cn";
import { fmtCompact, fmtCost, fmtInt, fmtPct, fmtTime, heatmapOpacity, seriesColor } from "./format";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

function BarList({ title, icon, items, emptyText, showMasked = false }) {
  const max = items.reduce((m, it) => Math.max(m, Number(it.tokens) || 0), 0);
  return (
    <Card title={title} icon={icon} padding="none">
      <div className="flex flex-col">
        {!items.length ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted">{emptyText}</p>
        ) : items.map((it, i) => {
          const pct = max > 0 ? Math.max(0, Math.min(1, (Number(it.tokens) || 0) / max)) : 0;
          return (
            <div key={it.id || i} className="flex flex-col gap-1 border-b border-w-5 px-4 py-2.5 last:border-b-0">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="w-4 shrink-0 text-right font-mono text-[11px] text-faint">{i + 1}</span>
                  <span className="truncate text-[13px] text-w-90">{it.name}</span>
                  {showMasked && it.masked ? (
                    <span className="hidden shrink-0 font-mono text-[11px] text-faint sm:inline">{it.masked}</span>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-2 font-mono text-[12px] tabular-nums text-w-90">
                  {fmtCompact(it.tokens)}
                  <span className="w-12 text-right text-w-70">{fmtPct(it.share)}</span>
                </span>
              </div>
              <span className="ms-6 h-[2px] w-full bg-w-8" aria-hidden="true">
                <span className="block h-[2px]" style={{ width: `${pct * 100}%`, backgroundColor: seriesColor(i) }} />
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function ModelsList({ items }) {
  const max = items.reduce((m, it) => Math.max(m, Number(it.tokens) || 0), 0);
  return (
    <Card title="Models" icon="model_training" padding="none">
      <div className="flex flex-col">
        {!items.length ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted">No model data for this period.</p>
        ) : items.map((it) => {
          const pct = max > 0 ? Math.max(0, Math.min(1, (Number(it.tokens) || 0) / max)) : 0;
          return (
            <div key={it.id} className="flex flex-col gap-1 border-b border-w-5 px-4 py-2.5 last:border-b-0">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-mono text-[12px] text-w-90">{it.name}</span>
                <span className="shrink-0 font-mono text-[12px] tabular-nums text-w-70">
                  {fmtCompact(it.tokens)} · {fmtInt(it.requests)} req
                </span>
              </div>
              <span className="h-[2px] w-full bg-w-8" aria-hidden="true">
                <span className="block h-[2px] bg-w-50" style={{ width: `${pct * 100}%` }} />
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Heatmap({ cells, max }) {
  return (
    <Card title="When" icon="schedule" padding="none" subtitle="Requests by hour (UTC) and weekday">
      <div className="overflow-x-auto p-4">
        <div className="flex min-w-[640px] flex-col gap-1">
          <div className="flex gap-1">
            <span className="w-8 shrink-0" />
            <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
              {HOURS.map((h) => (
                <span key={h} className="text-center font-mono text-[10px] text-faint">
                  {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
                </span>
              ))}
            </div>
          </div>
          {WEEKDAYS.map((day, w) => (
            <div key={day} className="flex items-center gap-1">
              <span className="w-8 shrink-0 font-mono text-[11px] text-label">{day}</span>
              <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
                {HOURS.map((h) => {
                  const count = cells[w * 24 + h] || 0;
                  const opacity = heatmapOpacity(count, max);
                  return (
                    <span
                      key={h}
                      title={`${day} ${String(h).padStart(2, "0")}:00 - ${fmtInt(count)} requests`}
                      className="h-5 border border-w-5"
                      style={{
                        backgroundColor: count > 0 ? `color-mix(in srgb, var(--color-highlight) ${Math.round(opacity * 100)}%, transparent)` : "transparent",
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

function RecentRequests({ items, pagination, onPageChange, onPageSizeChange }) {
  return (
    <Card title="Recent Requests" icon="receipt_long" padding="none">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse">
          <thead>
            <tr className="border-b border-w-10 bg-w-5">
              {["Time", "Model", "Key", "Tool", "Tokens", "Cost", "Latency", "Status"].map((h, i) => (
                <th
                  key={h}
                  className={cn(
                    "h-9 px-4 font-mono text-[11px] font-normal uppercase tracking-[0.02em] text-label",
                    i >= 4 && i <= 6 ? "text-right" : "text-left"
                  )}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!items.length ? (
              <tr><td colSpan={8} className="px-4 py-8 text-center text-[13px] text-muted">No requests in this period.</td></tr>
            ) : items.map((r, i) => {
              const ok = r.status === "ok" || r.status === "success" || !r.status;
              return (
                <tr key={`${r.timestamp}-${i}`} className="border-b border-w-5 transition-[background-color] duration-150 ease-terminal last:border-b-0 hover:bg-w-2">
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-w-70">{fmtTime(r.timestamp)}</td>
                  <td className="max-w-[220px] truncate px-4 py-2 font-mono text-[12px] text-w-90" title={r.model || ""}>{r.model || "-"}</td>
                  <td className="max-w-[180px] truncate px-4 py-2 text-[12px] text-w-90" title={r.keyMasked || ""}>{r.keyName || r.keyMasked || "-"}</td>
                  <td className="px-4 py-2 text-[12px] text-w-70">{r.tool || "-"}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-[12px] tabular-nums text-w-70">
                    {fmtInt(r.promptTokens)} / {fmtInt(r.completionTokens)}
                    {r.cachedTokens ? <span className="text-faint"> · {fmtInt(r.cachedTokens)} cached</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-[12px] tabular-nums text-w-90">{fmtCost(r.cost)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-[12px] tabular-nums text-w-70">
                    {r.latencyMs !== null && r.latencyMs !== undefined ? `${fmtInt(r.latencyMs)} ms` : "-"}
                  </td>
                  <td className="px-4 py-2">
                    <span className={cn("inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.02em]", ok ? "text-w-70" : "text-danger")}>
                      <span className={cn("size-1.5", ok ? "bg-highlight" : "bg-danger")} />
                      {ok ? "OK" : "Error"}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pagination && pagination.total > 0 ? (
        <div className="border-t border-w-8 px-4">
          <Pagination
            currentPage={pagination.page}
            pageSize={pagination.pageSize}
            totalItems={pagination.total}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        </div>
      ) : null}
    </Card>
  );
}

export default function WhoSection({ data, page, pageSize, onPageChange, onPageSizeChange }) {
  const consumers = data?.consumers || {};
  const heatmap = useMemo(() => (Array.isArray(data?.heatmap) ? data.heatmap : []), [data?.heatmap]);
  const max = useMemo(() => heatmap.reduce((m, v) => Math.max(m, Number(v) || 0), 0), [heatmap]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
          <span className="tracking-[-2px] text-foreground opacity-35">/</span>/ WHO
        </span>
        <span className="text-[12px] text-muted">Who pulled through the selected scope</span>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <BarList title="API Keys" icon="key" items={consumers.keys || []} emptyText="No API key usage in scope." showMasked />
        <BarList title="Client Tools" icon="terminal" items={consumers.tools || []} emptyText="No client tool recorded in scope." />
        <BarList title="Client IPs" icon="lan" items={consumers.ips || []} emptyText="No client IP recorded in scope." />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ModelsList items={consumers.models || []} />
        <Heatmap cells={heatmap} max={max} />
      </div>
      <RecentRequests
        items={data?.recent || []}
        pagination={data?.recentPagination}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
