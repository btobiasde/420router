"use client";

import Link from "next/link";
import { memo } from "react";
import { Card, Skeleton } from "@/shared/components/ui";
import useProviderNames from "@/shared/hooks/useProviderNames";
import { cn } from "@/shared/utils/cn";
import { formatCompact } from "@/shared/utils/format";
import { clientToolLabel } from "open-sse/utils/clientDetector.js";
import { fmtAgo, fmtInt, fmtMs, providerDisplayName } from "./useLiveUsage";

const MIN_MESSAGES = 3;
const HEAD = ["Client", "Account", "Model", "Context", "Speed", "Start", "Last"];
const NUMERIC_FROM = 3;

function toRow(session, now, accountNameById, providerName) {
  const timing = session.lastTiming || {};
  const seen = typeof session.lastSeenAt === "number" ? session.lastSeenAt : Date.parse(session.lastSeenAt);
  const provider = session.provider ? providerDisplayName(session.provider, providerName) : "";
  return {
    id: session.id,
    running: session.inFlight || 0,
    client: session.clientTool ? clientToolLabel(session.clientTool) : "API",
    key: session.apiKeyName || "No key",
    messages: session.messages || 0,
    account: accountNameById?.[session.connectionId] || "-",
    provider,
    model: session.model || "Unknown model",
    context: timing.contextTokens ? formatCompact(timing.contextTokens) : "-",
    speed: session.speed?.tpsP50 || timing.tps || null,
    start: session.speed?.ttftP50 ?? timing.ttftMs ?? null,
    last: session.inFlight > 0 ? "Running" : fmtAgo(seen, now),
  };
}

export function SessionsList({ sessions, loading = false, now, className, accountNameById }) {
  const providerName = useProviderNames();
  const rows = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && (s.inFlight > 0 || (s.messages || 0) >= MIN_MESSAGES))
    .map((s) => toRow(s, now, accountNameById, providerName))
    .sort((a, b) => b.running - a.running);

  return (
    <Card
      title="Latest conversations"
      padding="none"
      className={className}
      aria-busy={loading || undefined}
      action={(
        <Link href="/dashboard/sessions" className="inline-flex items-center gap-1 text-[12px] font-medium text-w-90 hover:text-foreground">
          All sessions
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">arrow_forward</span>
        </Link>
      )}
    >
      {loading ? (
        <div role="status" className="flex flex-col gap-3 p-4">
          <span className="sr-only">Loading conversations</span>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-7 w-full" />)}
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
          <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-foreground">forum</span>
          <p className="text-[13px] font-medium text-w-90">No conversations right now</p>
          <p className="text-[12px] text-muted">They appear as soon as a client sends a request.</p>
        </div>
      ) : (
        <>
          <table className="ui-table hidden md:table">
            <thead>
              <tr>{HEAD.map((label, i) => <th key={label} className={i >= NUMERIC_FROM ? "text-right" : undefined}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true" className={cn("size-1.5 shrink-0", row.running ? "bg-highlight" : "bg-w-24")} />
                      <span className="text-[13px] text-foreground">{row.client}</span>
                      <span className="text-[12px] text-muted">{row.key}, {fmtInt(row.messages)} messages</span>
                    </span>
                  </td>
                  <td className="max-w-[220px] truncate text-[13px]" title={`${row.account} ${row.provider}`}>{row.account} <span className="text-[12px] text-muted">{row.provider}</span></td>
                  <td className="max-w-[240px] truncate font-mono text-[12px]" title={row.model}>{row.model}</td>
                  <td className="text-right font-mono text-[12px]">{row.context}</td>
                  <td className="whitespace-nowrap text-right font-mono text-[12px]">{row.speed ? `${fmtInt(row.speed)} tok/s` : "-"}</td>
                  <td className="text-right font-mono text-[12px]">{row.start === null ? "-" : fmtMs(row.start)}</td>
                  <td className={cn("whitespace-nowrap text-right text-[12px]", row.running ? "text-highlight" : "text-muted")}>{row.running > 1 ? `${row.running} running` : row.last}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col divide-y divide-w-5 md:hidden">
            {rows.map((row) => (
              <li key={row.id} className="flex min-w-0 flex-col gap-1 px-4 py-2.5 text-[12px] text-w-70">
                <span className="flex items-center justify-between gap-3">
                  <span className="truncate text-[13px] font-medium text-foreground">{row.client} - {row.key}</span>
                  <span className={row.running ? "text-highlight" : "text-muted"}>{row.last}</span>
                </span>
                <span className="truncate font-mono">{row.model}</span>
                <span>{row.account}, {row.context} context{row.speed ? `, ${fmtInt(row.speed)} tok/s` : ""}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export default memo(SessionsList);
