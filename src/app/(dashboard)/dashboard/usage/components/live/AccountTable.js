"use client";

import { memo } from "react";
import { Badge, Card, Skeleton } from "@/shared/components/ui";
import useProviderNames from "@/shared/hooks/useProviderNames";
import { cn } from "@/shared/utils/cn";
import { fmtClock, fmtInt, fmtMoney, fmtPct, fmtReset, fmtTok, usePrefersReducedMotion } from "./useLiveUsage";

const MAX_ROWS = 10;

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
  const modelName =
 typeof limit.model === "string" ? limit.model : limit.model?.name || limit.model?.id || null;
  if (limit.kind === "session") return "Session";
  if (limit.kind === "weekly_all") return "Weekly";
  if (limit.kind === "weekly_scoped") return modelName || "Weekly";
  const parts = [
 limit.kind === "session" ? "Session" : limit.kind === "weekly_all" ? "Weekly" : limit.kind,
 modelName,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" - ") : null;
}

function resetsCountFor(entry) {
  return entry?.resetCredits && isFiniteNumber(entry.resetCredits.availableCount) && entry.resetCredits.availableCount > 0
 ? entry.resetCredits.availableCount
 : 0;
}

function planSummary(entry) {
  const limit = bindingLimit(entry?.limits);
  const resetsCount = resetsCountFor(entry);
  const parts = [];
  if (limit && isFiniteNumber(limit.percent)) {
 parts.push(`${Math.round(limit.percent)}% plan used`);
  }
  const resetsMs = limit?.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  if (limit && Number.isFinite(resetsMs)) {
 parts.push(`resets ${fmtReset(limit.resetsAt)}`);
  }
  if (resetsCount > 0) {
 parts.push(`${resetsCount} reset${resetsCount === 1 ? "" : "s"} available`);
  }
  return parts.join(" - ");
}

function PlanBlock({ account, active, reducedMotion, limitsLoading = false }) {
  const entry = account.__limitsEntry;
  if (!entry) {
 if (limitsLoading) {
 return <Skeleton aria-hidden="true" className="h-1.5 w-full " />;
 }
 return <span className="block text-[11px] text-faint">No plan data</span>;
  }
  const resetsCount = resetsCountFor(entry);
  const limit = bindingLimit(entry.limits);
  if (!limit) {
 if (resetsCount > 0) {
 return (
 <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
 <Badge variant="info" size="sm" className="tabular-nums">
 {resetsCount} reset{resetsCount === 1 ? "" : "s"}
 </Badge>
 </span>
 );
 }
 if (entry.message) {
 return (
 <span className="block truncate text-[11px] text-faint" title={entry.message}>
 {entry.message}
 </span>
 );
 }
 return <span className="block text-[11px] text-faint">No plan data</span>;
  }

  const percent = isFiniteNumber(limit.percent) ? limit.percent : 0;
  const clamped = Math.min(100, Math.max(0, percent));
  const clampedRounded = Math.round(clamped);
  const rounded = Math.round(percent);
  const severity = limit.severity;
  const resetsMs = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  const hasReset = Number.isFinite(resetsMs);
  const caption = limitCaption(limit);
  const barLabel = [
 caption,
 `${clampedRounded} percent used`,
 hasReset ? `resets at ${fmtReset(limit.resetsAt)}` : null,
 resetsCount > 0 ? `${resetsCount} reset${resetsCount === 1 ? "" : "s"} available` : null,
  ]
 .filter(Boolean)
 .join(", ");

  return (
 <span className="block">
 <span className="flex items-center gap-2">
 <span
 className={cn(
 "h-1.5 min-w-0 flex-1 overflow-hidden ",
 active ? "bg-w-10" : "bg-w-10"
 )}
 role="progressbar"
 aria-valuenow={clampedRounded}
 aria-valuetext={`${clampedRounded} percent used`}
 aria-valuemin={0}
 aria-valuemax={100}
 aria-label={barLabel}
 >
 <span
 className={cn(
 "block h-full ",
 severityBarClass(severity),
 !reducedMotion && "transition-[width] duration-300 ease-out"
 )}
 style={{ width: `${clamped}%` }}
 />
 </span>
 <span
 className={cn(
 "shrink-0 text-[11px] font-medium tabular-nums tracking-tight",
 severity === "high" || severity === "critical" ? "text-danger" : "text-w-90"
 )}
 >
 {rounded}%
 </span>
 </span>
 {(hasReset || resetsCount > 0) && (
 <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
 {hasReset && (
 <span className="text-[10px] leading-none text-faint">
 {"resets "}
 <span className="tabular-nums">{fmtReset(limit.resetsAt)}</span>
 </span>
 )}
 {resetsCount > 0 && (
 <Badge variant="info" size="sm" className="tabular-nums">
 {resetsCount} reset{resetsCount === 1 ? "" : "s"}
 </Badge>
 )}
 </span>
 )}
 </span>
  );
}

function AccountRow({ account, active, onSelectAccount, minutes, index, reducedMotion, limitsLoading = false }) {
  const providerName = useProviderNames();
  if (!account) return null;
  const connectionId = account.connectionId;
  const name = account.name || (connectionId ? String(connectionId).slice(0, 8) : "Unknown account");
  const sessions = isFiniteNumber(account.sessions) ? account.sessions : 0;
  const runningSessions = isFiniteNumber(account.runningSessions) ? account.runningSessions : 0;
  const inFlight = isFiniteNumber(account.inFlight) ? account.inFlight : 0;
  const requests = isFiniteNumber(account.requests) ? account.requests : 0;
  const errors = isFiniteNumber(account.errors) ? account.errors : 0;
  const total = requests + errors;
  const errorRate = total > 0 ? errors / total : null;
  const providerLabel = account.provider ? providerName(account.provider) : null;

  const subline = [
 providerLabel || null,
 `${fmtInt(sessions)} session${sessions === 1 ? "" : "s"}`,
 runningSessions > 0 ? `${fmtInt(runningSessions)} running` : null,
  ]
 .filter(Boolean)
 .join(" - ");

  const titleLines = [
 name,
 providerLabel ? `Provider ${providerLabel}` : null,
 `Requests ${fmtInt(requests)} - Errors ${fmtInt(errors)}${errorRate !== null ? ` (${fmtPct(errorRate, 1)})` : ""}`,
 isFiniteNumber(account.medianTps) && account.medianTps > 0 ? `Generation speed ${fmtTok(account.medianTps)} tok/s p50` : null,
 `Cache hit ${fmtPct(account.cacheHitRate, 1)}`,
 isFiniteNumber(account.costEst) ? `Cost est. ${fmtMoney(account.costEst)}` : null,
 inFlight > 0 ? `In flight ${fmtInt(inFlight)}` : null,
 account.lastAt ? `Last activity ${fmtClock(account.lastAt)}` : null,
 Number.isFinite(minutes) && minutes > 0 ? `Window ${fmtInt(minutes)} min` : null,
  ].filter(Boolean);

  const planText = planSummary(account.__limitsEntry || null);

  const ariaLabel = [
 name,
 `output throughput ${fmtTok(account.outTokS)} tok/s`,
 isFiniteNumber(account.medianTps) && account.medianTps > 0 ? `generation speed ${fmtTok(account.medianTps)} tok/s p50` : null,
 `${fmtInt(account.reqMin)} per minute`,
 runningSessions > 0 ? `${fmtInt(runningSessions)} running` : null,
 planText || null,
 active ? "active filter - select to clear" : "select to filter",
  ]
 .filter(Boolean)
 .join(" - ");

  const handleClick = () => {
 if (typeof onSelectAccount !== "function" || !connectionId) return;
 onSelectAccount(active ? null : connectionId);
  };

  return (
 <button
 type="button"
 onClick={handleClick}
 aria-pressed={active}
 aria-label={ariaLabel}
 title={titleLines.join("\n")}
 className={cn(
 "block w-full px-2 py-2 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
 "hover:bg-w-5 active:opacity-80",
 "focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70",
 active && "bg-w-10 ring-1 ring-inset ring-brand-500/40"
 )}
 >
 <span className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
 <span className="flex min-w-0 flex-1 items-start justify-between gap-3">
 <span className="min-w-0">
 <span className="flex min-w-0 items-center gap-1.5">
 {runningSessions > 0 && (
 <span
 aria-hidden="true"
 className="size-1.5 shrink-0 bg-highlight"
 />
 )}
 <span className="truncate text-[13px] font-medium tracking-tight text-w-90">{name}</span>
 </span>
 <span className="block truncate text-[11px] text-muted">{subline}</span>
 </span>
 <span className="shrink-0 text-right">
 <span className="block text-[13px] font-medium tabular-nums tracking-tight text-w-90">
 {fmtTok(account.outTokS)}
 <span className="text-[11px] font-normal text-muted"> tok/s</span>
 </span>
 <span className="block text-[11px] tabular-nums text-muted">
 {fmtInt(account.reqMin)}/min
 </span>
 {isFiniteNumber(account.medianTps) && account.medianTps > 0 ? (
 <span className="block text-[11px] tabular-nums text-muted">
 gen {fmtTok(account.medianTps)} tok/s p50
 </span>
 ) : null}
 </span>
 </span>
 <span className="w-full shrink-0 sm:w-36">
 <PlanBlock account={account} active={active} reducedMotion={reducedMotion} limitsLoading={limitsLoading} />
 </span>
 </span>
 </button>
  );
}

function AccountsSkeleton() {
  return (
 <div aria-hidden="true" className="flex flex-col gap-1">
 {[0, 1, 2, 3].map((i) => (
 <div key={i} className="flex flex-col gap-2 px-2 py-2 sm:flex-row sm:items-center sm:gap-3">
 <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
 <div className="min-w-0 flex-1">
 <Skeleton className="h-3.5 w-1/3" />
 <Skeleton className="mt-1.5 h-3 w-1/2" />
 </div>
 <div className="shrink-0">
 <Skeleton className="ml-auto h-3.5 w-14" />
 <Skeleton className="ml-auto mt-1.5 h-3 w-10" />
 </div>
 </div>
 <div className="w-full shrink-0 sm:w-36">
 <Skeleton className="h-1.5 w-full " />
 <Skeleton className="mt-1.5 h-2.5 w-16" />
 </div>
 </div>
 ))}
 </div>
  );
}

export function AccountTable({
  byAccount,
  limitsById,
  activeConnectionId,
  onSelectAccount,
  loading = false,
  limitsLoading = false,
  minutes = 60,
  className,
}) {
  const reducedMotion = usePrefersReducedMotion();
  const isLoading = loading;
  const rows = (Array.isArray(byAccount) ? byAccount : []).filter(Boolean);
  const visible = rows.slice(0, MAX_ROWS);
  const hasFilter = Boolean(activeConnectionId);

  return (
 <Card
 title="Accounts"
 subtitle="Live flow and plan pressure"
 className={className}
 aria-busy={isLoading || undefined}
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
 {isLoading ? (
 <div role="status">
 <span className="sr-only">Loading accounts</span>
 <AccountsSkeleton />
 </div>
 ) : rows.length === 0 ? (
 <div className="flex flex-col items-center px-4 py-8 text-center">
 <span className="flex size-10 items-center justify-center bg-w-10 text-foreground">
 <span aria-hidden="true" className="material-symbols-outlined text-[20px]">
 group
 </span>
 </span>
 <p className="mt-3 text-[13px] font-medium tracking-tight text-w-90">
 No active accounts in this window.
 </p>
 <p className="mt-1 text-[12px] text-muted">
 Accounts appear here once a session-tracked request completes.
 </p>
 </div>
 ) : (
 <>
 <div className="-mx-2 flex flex-col gap-1">
 {visible.map((account, index) => {
 if (!account) return null;
 const enriched = {
 ...account,
 __limitsEntry: limitsById ? limitsById[account.connectionId] || null : null,
 };
 return (
 <AccountRow
 key={account.connectionId ?? index}
 account={enriched}
 active={Boolean(activeConnectionId) && account.connectionId === activeConnectionId}
 onSelectAccount={onSelectAccount}
 minutes={minutes}
 index={index}
 reducedMotion={reducedMotion}
 limitsLoading={limitsLoading}
 />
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
