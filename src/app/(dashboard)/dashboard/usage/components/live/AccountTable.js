"use client";

import { memo } from "react";
import { Card, Skeleton } from "@/shared/components/ui";
import useComboStatus from "@/shared/hooks/useComboStatus";
import { agentsByAccount } from "@/shared/utils/agentCounts";
import useProviderNames from "@/shared/hooks/useProviderNames";
import { cn } from "@/shared/utils/cn";
import { fmtInt, fmtMs, fmtPct, fmtRate, fmtReset, fmtTok, providerDisplayName, usePrefersReducedMotion } from "./useLiveUsage";

const MAX_ROWS = 10;

const COLUMNS = [
  { key: "account", label: "Account", align: "left" },
  { key: "provider", label: "Provider", align: "left" },
  { key: "agents", label: "Agents running", align: "right" },
  { key: "speed", label: "Speed (tok/s)", align: "right", hint: "Tokens per second while writing a response" },
  { key: "start", label: "Start", align: "right", hint: "Time to first token" },
  { key: "reqMin", label: "Requests/min", align: "right" },
  { key: "errors", label: "Errors", align: "right" },
  { key: "plan", label: "Plan left", align: "right" },
];

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function severityBarClass(severity) {
  if (severity === "high" || severity === "critical") return "bg-danger";
  if (severity === "warning") return "bg-warning";
  return "bg-foreground";
}

function bindingLimit(limits) {
  if (!Array.isArray(limits) || limits.length === 0) return null;
  const flagged = limits.find((limit) => limit && limit.binding);
  if (flagged) return flagged;
  let best = null;
  for (const limit of limits) {
    if (!limit) continue;
    const percent = isFiniteNumber(limit.percent) ? limit.percent : -Infinity;
    const bestPercent = best && isFiniteNumber(best.percent) ? best.percent : -Infinity;
    if (!best || percent > bestPercent) best = limit;
  }
  return best;
}

function limitCaption(limit) {
  const modelName = typeof limit.model === "string" ? limit.model : limit.model?.name || limit.model?.id || null;
  if (limit.kind === "session") return "Session";
  if (limit.kind === "weekly_all") return "Weekly";
  if (limit.kind === "weekly_scoped") return modelName || "Weekly";
  const parts = [limit.kind === "session" ? "Session" : limit.kind === "weekly_all" ? "Weekly" : limit.kind, modelName].filter(Boolean);
  return parts.length > 0 ? parts.join(" - ") : "Plan";
}

function planState(entry) {
  const limit = bindingLimit(entry?.limits);
  if (!limit || !isFiniteNumber(limit.percent)) return null;
  const used = Math.max(0, Math.min(100, limit.percent));
  const left = Math.max(0, Math.min(100, 100 - used));
  const resetsMs = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  const resetsAt = Number.isFinite(resetsMs) ? limit.resetsAt : null;
  const title = [
    limitCaption(limit),
    `${Math.round(used)}% used`,
    `${Math.round(left)}% left`,
    resetsAt ? `resets ${fmtReset(resetsAt)}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return { left, used, severity: limit.severity, resetsAt, title };
}

function PlanCell({ entry, reducedMotion }) {
  const plan = planState(entry);
  if (!plan) return <span className="text-muted">-</span>;
  const leftRounded = Math.round(plan.left);
  return (
    <span className="inline-flex min-w-0 flex-col items-end gap-1" title={plan.title}>
      <span className="flex items-center justify-end gap-2">
        <span
          className="h-1.5 w-14 overflow-hidden bg-w-10"
          role="progressbar"
          aria-valuenow={leftRounded}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={`${leftRounded} percent plan left`}
          aria-label={plan.title}
        >
          <span
            className={cn("block h-full", severityBarClass(plan.severity), !reducedMotion && "transition-[width] duration-300 ease-out")}
            style={{ width: `${plan.left}%` }}
          />
        </span>
        <span className={cn("whitespace-nowrap text-[12px] font-medium tabular-nums", plan.severity === "high" || plan.severity === "critical" ? "text-danger" : "text-w-90")}>
          {leftRounded}% left
        </span>
      </span>
      {plan.resetsAt ? <span className="whitespace-nowrap text-[11px] text-muted">resets {fmtReset(plan.resetsAt)}</span> : null}
    </span>
  );
}

function accountView(account, limitsById, agents) {
  const connectionId = account.connectionId;
  const id = connectionId ? String(connectionId) : "";
  const name = account.name && account.name !== id.slice(0, 8) ? account.name : "Deleted account";
  const sessions = isFiniteNumber(account.sessions) ? account.sessions : 0;
  const seats = agents.get(connectionId) || null;
  const running = seats?.running || 0;
  const inFlight = isFiniteNumber(account.inFlight) ? account.inFlight : 0;
  const requests = isFiniteNumber(account.requests) ? account.requests : 0;
  const errors = isFiniteNumber(account.errors) ? account.errors : 0;
  const total = requests + errors;
  const errorRate = total > 0 ? errors / total : null;
  const limitsEntry = limitsById ? limitsById[connectionId] || null : null;
  return { connectionId, name, sessions, running, agentsText: seats?.max ? `${running} of ${seats.max}` : fmtInt(running), inFlight, requests, errors, errorRate, limitsEntry };
}

export function AccountTable({
  byAccount,
  limitsById,
  activeConnectionId,
  onSelectAccount,
  loading = false,
  className,
}) {
  const reducedMotion = usePrefersReducedMotion();
  const providerName = useProviderNames();
  const agents = agentsByAccount(useComboStatus());
  const rows = (Array.isArray(byAccount) ? byAccount : []).filter(Boolean);
  const visible = rows.slice(0, MAX_ROWS);
  const hasFilter = Boolean(activeConnectionId);

  const select = (account, active) => {
    if (typeof onSelectAccount !== "function" || !account.connectionId) return;
    onSelectAccount(active ? null : account.connectionId);
  };

  return (
    <Card
      title="Accounts"
      subtitle="Agents, speed, requests and plan left per account"
      className={className}
      aria-busy={loading || undefined}
      action={
        hasFilter && typeof onSelectAccount === "function" ? (
          <button
            type="button"
            onClick={() => onSelectAccount(null)}
            aria-label="Clear account filter"
            title="Show all accounts"
            className={cn(
              "inline-flex h-6 shrink-0 items-center justify-center gap-1 px-2 text-[11px] font-medium tracking-tight",
              "text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 hover:text-w-90",
              "active:bg-w-10 focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
            )}
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
              filter_alt_off
            </span>
            All accounts
          </button>
        ) : undefined
      }
    >
      {loading ? (
        <div role="status">
          <span className="sr-only">Loading accounts</span>
          <div aria-hidden="true" className="flex flex-col gap-2 py-1">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-4">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="ml-auto h-3.5 w-10" />
                <Skeleton className="h-3.5 w-10" />
                <Skeleton className="h-3.5 w-12" />
                <Skeleton className="h-3.5 w-20" />
              </div>
            ))}
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <span className="flex size-10 items-center justify-center bg-w-10 text-foreground">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px]">
              group
            </span>
          </span>
          <p className="mt-3 text-[13px] font-medium tracking-tight text-w-90">No active accounts in this window.</p>
          <p className="mt-1 text-[12px] text-muted">Accounts appear here once a session-tracked request completes.</p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto scroll-thin-x md:block">
            <table className="w-full text-[13px]" aria-label="Accounts">
              <thead>
                <tr className="border-b border-w-8-subtle">
                  {COLUMNS.map((col) => (
                    <th
                      key={col.key}
                      scope="col"
                      title={col.hint}
                      className={cn(
                        "whitespace-nowrap px-2 py-2 align-bottom font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label",
                        col.align === "right" ? "text-right" : "text-left"
                      )}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-w-5">
                {visible.map((account, index) => {
                  const v = account ? accountView(account, limitsById, agents) : null;
                  if (!v) return null;
                  const active = Boolean(activeConnectionId) && v.connectionId === activeConnectionId;
                  const providerLabel = account.provider ? providerDisplayName(account.provider, providerName) : "-";
                  const errorClass = v.errors > 0 ? ((v.errorRate ?? 0) >= 0.1 ? "font-medium text-danger" : "font-medium text-warning") : "text-muted";
                  return (
                    <tr
                      key={v.connectionId ?? index}
                      className={cn("transition-[background-color] duration-150 ease-terminal hover:bg-w-5", active && "bg-w-10")}
                    >
                      <td className="px-2 py-2.5">
                        <button
                          type="button"
                          onClick={() => select(account, active)}
                          aria-pressed={active}
                          aria-label={`${v.name}${active ? ", active filter, select to clear" : ", select to filter"}`}
                          title={v.connectionId ? `${v.name}${active ? " - select to clear filter" : " - select to filter"}` : v.name}
                          className="flex min-w-0 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                        >
                          {v.running > 0 ? <span aria-hidden="true" className="size-1.5 shrink-0 bg-highlight" /> : null}
                          <span className={cn("min-w-0 break-words text-[13px] font-medium tracking-tight", active ? "text-foreground" : "text-w-90")}>
                            {v.name}
                          </span>
                        </button>
                      </td>
                      <td className="px-2 py-2.5 text-w-70">
                        <span className="block break-words">{providerLabel}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90" title={`${fmtInt(v.sessions)} sessions - ${fmtInt(v.inFlight)} requests in flight`}>
                        {v.agentsText}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90" title={`Median speed while writing ${fmtTok(account.medianTps)} tok/s`}>
                        {fmtTok(account.medianTps)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90" title={`Median time to first token ${fmtMs(account.ttftP50Ms)}`}>
                        {fmtMs(account.ttftP50Ms)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-w-90" title={`${fmtInt(v.requests)} requests in window`}>
                        {fmtRate(account.reqMin)}
                      </td>
                      <td className={cn("whitespace-nowrap px-2 py-2.5 text-right tabular-nums", errorClass)} title={`${fmtInt(v.errors)} errors${v.errorRate !== null ? ` - ${fmtPct(v.errorRate, 1)} of attempts` : ""}`}>
                        {fmtInt(v.errors)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        <PlanCell entry={v.limitsEntry} reducedMotion={reducedMotion} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-2 md:hidden">
            {visible.map((account, index) => {
              const v = account ? accountView(account, limitsById, agents) : null;
              if (!v) return null;
              const active = Boolean(activeConnectionId) && v.connectionId === activeConnectionId;
              const providerLabel = account.provider ? providerDisplayName(account.provider, providerName) : "-";
              return (
                <div key={v.connectionId ?? index} className={cn("flex flex-col gap-2 bg-w-5 px-3 py-2.5", active && "bg-w-10")}>
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => select(account, active)}
                      aria-pressed={active}
                      aria-label={`${v.name}${active ? ", active filter, select to clear" : ", select to filter"}`}
                      className="flex min-w-0 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                    >
                      {v.running > 0 ? <span aria-hidden="true" className="size-1.5 shrink-0 bg-highlight" /> : null}
                      <span className="min-w-0 break-words text-[13px] font-medium tracking-tight text-w-90">{v.name}</span>
                    </button>
                    <span className="shrink-0 text-[12px] text-muted">{providerLabel}</span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px]">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Agents running</dt>
                      <dd className="tabular-nums text-w-90">{v.agentsText}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Speed tok/s</dt>
                      <dd className="tabular-nums text-w-90">{fmtTok(account.medianTps)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Start</dt>
                      <dd className="tabular-nums text-w-90">{fmtMs(account.ttftP50Ms)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Requests/min</dt>
                      <dd className="tabular-nums text-w-90">{fmtRate(account.reqMin)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Errors</dt>
                      <dd className={cn("tabular-nums", v.errors > 0 ? "text-danger" : "text-w-90")}>{fmtInt(v.errors)}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted">Plan left</dt>
                      <dd className="tabular-nums text-w-90">
                        <PlanCell entry={v.limitsEntry} reducedMotion={reducedMotion} />
                      </dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>

          {rows.length > MAX_ROWS && (
            <p className="px-2 pt-2 text-[11px] tabular-nums text-faint">
              Showing {fmtInt(visible.length)} of {fmtInt(rows.length)} accounts
            </p>
          )}
        </>
      )}
    </Card>
  );
}

export default memo(AccountTable);
