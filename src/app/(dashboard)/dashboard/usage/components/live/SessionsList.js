"use client";

import Link from "next/link";
import { memo } from "react";
import { Badge, Button, Card, Skeleton } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { fmtAgo, fmtClock, fmtInt, fmtMs, usePrefersReducedMotion } from "./useLiveUsage";

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function SessionRow({ session, now, index, reducedMotion }) {
  if (!session || typeof session !== "object") return null;

  const running = session.status === "running";
  const lastSeenMs = typeof session.lastSeenAt === "number" ? session.lastSeenAt : Date.parse(session.lastSeenAt);
  const lastTiming = session.lastTiming || null;
  const timingFailed = Boolean(lastTiming && lastTiming.ok === false);
  const hasTps = Boolean(lastTiming && isFiniteNumber(lastTiming.tps) && lastTiming.tps > 0);
  const hasTotal = Boolean(lastTiming && isFiniteNumber(lastTiming.totalMs) && lastTiming.totalMs >= 0);
  const messages = isFiniteNumber(session.messages) && session.messages > 0 ? session.messages : 0;
  const rewrites = isFiniteNumber(session.rewrites) && session.rewrites > 0 ? session.rewrites : 0;

  const titleLine = [session.clientTool || "api", session.apiKeyName || null]
 .filter(Boolean)
 .join(" - ");
  const modelLine = [session.model || "Unknown model", session.provider || null, session.effort || null]
 .filter(Boolean)
 .join(" - ");
  const agoLabel = fmtAgo(lastSeenMs, now);
  const rowTitle = [
 session.model || "Unknown model",
 running ? "running" : "idle",
 `last seen ${fmtClock(session.lastSeenAt)}`,
 isFiniteNumber(session.inFlight) && session.inFlight > 0 ? `${fmtInt(session.inFlight)} in flight` : null,
  ]
 .filter(Boolean)
 .join(" - ");

  let timingLine;
  if (!lastTiming) {
 timingLine = "no completed request yet";
  } else {
 const parts = [];
 if (hasTotal) parts.push(`${fmtMs(lastTiming.totalMs)} total`);
 if (hasTps) parts.push(`${fmtInt(lastTiming.tps)} tok/s`);
 if (agoLabel !== "-") parts.push(agoLabel);
 timingLine = parts.length > 0 ? parts.join(" - ") : "-";
  }

  const ariaLabel = `Open sessions - ${titleLine}, ${modelLine}, ${running ? "running" : "idle"}, ${timingLine}${messages > 0 ? `, ${fmtInt(messages)} messages` : ""}${rewrites > 0 ? `, ${fmtInt(rewrites)} rewrites` : ""}`;

  return (
 <Link
 href="/dashboard/sessions"
 title={rowTitle}
 aria-label={ariaLabel}
 className={cn(
 "block px-2 py-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal motion-reduce:transition-none",
 "hover:bg-w-5 active:bg-w-10",
 "focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
 )}
 >
 <span className="flex items-start gap-2">
 <span
 aria-hidden="true"
 className={cn(
 "mt-1 size-2 shrink-0 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
 running ? "bg-highlight" : "bg-faint"
 )}
 />
 <span className="min-w-0 flex-1">
 <span className="block truncate text-[13px] font-medium tracking-tight text-w-90" title={titleLine}>
 {titleLine}
 </span>
 <span className="block truncate text-[11px] text-muted" title={modelLine}>
 {modelLine}
 </span>
 <span
 key={lastTiming ? lastTiming.at || "none" : "none"}
 className={cn(
 "block truncate text-[11px] tabular-nums [animation-fill-mode:backwards]",
 timingFailed ? "text-danger" : "text-muted",
 !reducedMotion && "fade-in"
 )}
 style={!reducedMotion && index > 0 ? { animationDelay: `${Math.min(index, 8) * 40}ms` } : undefined}
 >
 {timingLine}
 </span>
 </span>
 <span aria-hidden="true" className="flex shrink-0 flex-col items-end gap-1">
 {messages > 0 ? (
 <span title={`${fmtInt(messages)} messages`}>
 <Badge variant="default" size="sm" className="tabular-nums">
 {fmtInt(messages)}
 </Badge>
 </span>
 ) : null}
 {rewrites > 0 ? (
 <span title={`${fmtInt(rewrites)} provider rewrites in this session`}>
 <Badge variant="warning" size="sm" className="tabular-nums">
 R{fmtInt(rewrites)}
 </Badge>
 </span>
 ) : null}
 </span>
 </span>
 </Link>
  );
}

function SessionsSkeleton() {
  return (
 <div aria-hidden="true" className="-mx-2 flex flex-col gap-1">
 {[0, 1, 2, 3].map((i) => (
 <div key={i} className="flex items-start gap-2 px-2 py-2">
 <Skeleton className="mt-1 size-2 shrink-0 " />
 <div className="min-w-0 flex-1">
 <Skeleton className="h-3.5 w-1/3" />
 <Skeleton className="mt-1.5 h-3 w-1/2" />
 <Skeleton className="mt-1.5 h-3 w-2/5" />
 </div>
 <Skeleton className="h-5 w-8 shrink-0" />
 </div>
 ))}
 </div>
  );
}

export function SessionsList({ sessions, loading = false, now, className }) {
  const reducedMotion = usePrefersReducedMotion();
  const isLoading = Boolean(loading);
  const rows = (Array.isArray(sessions) ? sessions : []).filter((s) => s && typeof s === "object");

  return (
 <Card
 title="Latest sessions"
 className={className}
 aria-busy={isLoading || undefined}
 action={<Button href="/dashboard/sessions" variant="ghost" size="xs" iconRight="arrow_forward" aria-label="Open all sessions" />}
 >
 {isLoading ? (
 <div role="status">
 <span className="sr-only">Loading sessions</span>
 <SessionsSkeleton />
 </div>
 ) : rows.length === 0 ? (
 <div className="flex flex-col items-center px-4 py-8 text-center">
 <span className="flex size-10 items-center justify-center bg-w-10 text-foreground">
 <span aria-hidden="true" className="material-symbols-outlined text-[20px]">
 group
 </span>
 </span>
 <p className="mt-3 text-[13px] font-medium tracking-tight text-w-90">No live sessions.</p>
 <p className="mt-1 text-[12px] text-muted">Idle sessions expire after 1 hour.</p>
 </div>
 ) : (
 <ul className="-mx-2 flex list-none flex-col gap-1">
 {rows.map((session, index) => (
 <li key={session.id ? String(session.id) : `row-${index}`}>
 <SessionRow session={session} now={now} index={index} reducedMotion={reducedMotion} />
 </li>
 ))}
 </ul>
 )}
 </Card>
  );
}

export default memo(SessionsList);
