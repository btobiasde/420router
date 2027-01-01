"use client";

import { useState } from "react";
import { Card, Crosshairs, Pagination, StatTile } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import ProbeChart from "./ProbeChart";
import StatusBadge from "./StatusBadge";
import {
  MAX_TILE_SERIES,
  fmtClock,
  fmtDayClock,
  fmtInt,
  fmtMs,
  fmtRate,
  fmtSpeed,
  fmtTps,
  lineColors,
  seriesKey,
  seriesLabel,
} from "./probeHelpers";

function SummaryTiles({ accounts, windowKey, showTask }) {
  const label = windowKey === "day" ? "24H" : "7D";
  const keys = accounts.map((a) => seriesKey(a.taskId, a.connectionId));
  const colors = lineColors(keys, keys);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {accounts.map((a, index) => {
        const summary = windowKey === "day" ? a.day : a.week;
        const last = a.last;
        const name = seriesLabel(a, showTask);
        return (
          <section key={keys[index]} className="flex min-w-0 flex-col gap-1.5" aria-label={`${name} summary`}>
            <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-none" style={{ backgroundColor: colors[keys[index]] }} />
              <span className="truncate">{name}</span>
              <span className="truncate normal-case tracking-normal text-faint">{a.model}</span>
            </div>
            <div className="relative grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
              <Crosshairs />
              <StatTile
                label="Median tok/s"
                value={fmtSpeed(summary?.tpsMedian)}
                subtitle={`${label} - p10 ${fmtSpeed(summary?.tpsP10)} - p90 ${fmtSpeed(summary?.tpsP90)}`}
                active
                className="min-w-0"
              />
              <StatTile
                label="TTFT p50"
                value={fmtMs(summary?.ttftP50)}
                subtitle={`p90 ${fmtMs(summary?.ttftP90)} - total p50 ${fmtMs(summary?.totalP50)}`}
                className="min-w-0"
              />
              <StatTile
                label="Success rate"
                value={fmtRate(summary?.successRate)}
                subtitle={`${fmtInt(summary?.failed)} failed - ${fmtInt(summary?.busy)} busy of ${fmtInt(summary?.count)}`}
                className="min-w-0"
              />
              <StatTile
                label="Last probe"
                value={last ? fmtTps(last.tps) : "-"}
                subtitle={
                  last ? (
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <StatusBadge row={last} />
                      <span className="font-mono text-[11px] text-muted">{fmtClock(last.timestamp)}</span>
                    </span>
                  ) : (
                    "No probe yet"
                  )
                }
                className="min-w-0"
              />
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Nothing() {
  return <div className="px-4 py-6 text-center font-mono text-[11px] text-w-70">No probes yet. Values appear after the first run.</div>;
}

function AccountTable({ accounts, showTask }) {
  if (!accounts.length) return <Nothing />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[880px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-w-10 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
            <th className="px-4 py-2 font-medium">{showTask ? "Task / account" : "Account"}</th>
            <th className="px-4 py-2 font-medium">Last test</th>
            <th className="px-4 py-2 text-right font-medium">Speed now</th>
            <th className="px-4 py-2 text-right font-medium">Usual, 24 h</th>
            <th className="px-4 py-2 text-right font-medium">Slow phases, 24 h</th>
            <th className="px-4 py-2 text-right font-medium">Start, 24 h</th>
            <th className="px-4 py-2 text-right font-medium">Usual, 7 d</th>
            <th className="px-4 py-2 text-right font-medium">Slow phases, 7 d</th>
            <th className="px-4 py-2 text-right font-medium">Tests, 24 h</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={seriesKey(a.taskId, a.connectionId)} className="border-b border-w-10 last:border-0 hover:bg-w-2">
              <td className="px-4 py-2">
                <div className="font-medium text-foreground">{seriesLabel(a, showTask)}</div>
                <div className="font-mono text-[11px] text-w-70">{a.model}</div>
              </td>
              <td className="px-4 py-2">
                <div className="flex items-center gap-2">
                  <StatusBadge row={a.last} />
                  <span className="font-mono text-[11px] text-w-70">{a.last ? fmtClock(a.last.timestamp) : "-"}</span>
                </div>
                {a.last && !a.last.ok && a.last.error ? (
                  <div className={cn("mt-0.5 max-w-[260px] truncate font-mono text-[11px]", a.last.status === "busy" ? "text-warning" : "text-danger")} title={a.last.error}>{a.last.error}</div>
                ) : null}
              </td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.last?.tps)}</td>
              <td className="px-4 py-2 text-right font-mono font-medium text-highlight">{fmtTps(a.day?.tpsMedian)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.day?.tpsP10)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(a.day?.ttftP50)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.week?.tpsMedian)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.week?.tpsP10)}</td>
              <td className="px-4 py-2 text-right font-mono">
                {fmtInt(a.day?.ok)}
                {a.day?.failed ? <span className="text-danger"> ({fmtInt(a.day.failed)} failed)</span> : null}
                {a.day?.busy ? <span className="text-warning"> ({fmtInt(a.day.busy)} busy)</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RecentTable({ recent, showTask }) {
  if (!recent.length) return <Nothing />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-w-10 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
            <th className="px-4 py-2 font-medium">Time</th>
            {showTask ? <th className="px-4 py-2 font-medium">Task</th> : null}
            <th className="px-4 py-2 font-medium">Account</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 text-right font-medium">tok/s</th>
            <th className="px-4 py-2 text-right font-medium">Start</th>
            <th className="px-4 py-2 text-right font-medium">Writing</th>
            <th className="px-4 py-2 text-right font-medium">Total</th>
            <th className="px-4 py-2 text-right font-medium">Output tokens</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((r) => (
            <tr key={`${seriesKey(r.taskId, r.connectionId)}::${r.id}`} className="border-b border-w-10 last:border-0 hover:bg-w-2">
              <td className="px-4 py-2 font-mono text-[11px] text-w-70">{fmtDayClock(r.timestamp)}</td>
              {showTask ? <td className="px-4 py-2">{r.taskName}</td> : null}
              <td className="px-4 py-2">{r.accountName}</td>
              <td className="px-4 py-2" title={r.ok ? undefined : r.error || undefined}><StatusBadge row={r} /></td>
              <td className={cn("px-4 py-2 text-right font-mono", r.ok && "font-medium text-highlight")}>{fmtTps(r.tps)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(r.ttftMs)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(r.genMs)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(r.totalMs)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtInt(r.outputTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ProbeResults({ accounts, recent, windowKey, showTask }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const current = Math.min(page, Math.max(1, Math.ceil(recent.length / pageSize)));
  const rows = recent.slice((current - 1) * pageSize, current * pageSize);
  return (
    <>
      {accounts.length <= MAX_TILE_SERIES ? <SummaryTiles accounts={accounts} windowKey={windowKey} showTask={showTask} /> : null}
      <Card padding="none" title="Results per account" subtitle="Last probe, 24H and 7D values per account">
        <AccountTable accounts={accounts} showTask={showTask} />
      </Card>
      <Card padding="md">
        <ProbeChart accounts={accounts} windowKey={windowKey} showTask={showTask} />
      </Card>
      <Card padding="none" title="Recent probes" subtitle="Newest first">
        <RecentTable recent={rows} showTask={showTask} />
        {recent.length > 10 ? (
          <Pagination
            currentPage={current}
            pageSize={pageSize}
            totalItems={recent.length}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            className="border-t border-w-5 px-4"
          />
        ) : null}
      </Card>
    </>
  );
}
