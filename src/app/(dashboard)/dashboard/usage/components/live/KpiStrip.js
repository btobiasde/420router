"use client";

import Link from "next/link";
import { Skeleton } from "@/shared/components/Loading";
import StatTile from "@/shared/components/StatTile";
import Crosshairs from "@/shared/components/Crosshairs";
import { cn } from "@/shared/utils/cn";
import { fmtDeltaPct, fmtInt, fmtMoney, fmtPct, fmtTok, useTweenedNumber } from "./useLiveUsage";

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function deltaText(deltaPct) {
  if (!isFiniteNumber(deltaPct) || Math.abs(deltaPct) <= 0.05) return "";
  return ` (${deltaPct > 0 ? "+" : ""}${fmtDeltaPct(deltaPct)})`;
}

export function KpiStrip({ summary, paused, minutes = 60 }) {
  const outTokSDisplay = useTweenedNumber(isFiniteNumber(summary?.outTokS) ? summary.outTokS : 0);
  const reqMinDisplay = useTweenedNumber(isFiniteNumber(summary?.reqMin) ? summary.reqMin : 0);

  if (!summary) {
    return (
      <div className="relative grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-5" role="group" aria-label="Live usage summary, loading">
        <Crosshairs />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
        <span className="sr-only">Loading live usage</span>
      </div>
    );
  }

  const errors = summary.errorsWindow ?? {};
  const errorCount = isFiniteNumber(errors.count) ? errors.count : 0;
  const errorRate = isFiniteNumber(errors.rate) ? errors.rate : 0;
  const errorTotal = isFiniteNumber(errors.total) ? errors.total : 0;
  const errorRateTone = errorRate >= 0.05 ? "text-danger" : errorRate >= 0.01 ? "text-warning" : "text-w-90";
  const costAvailable = isFiniteNumber(summary.costPerMinEst);
  const cacheAvailable = isFiniteNumber(summary.cacheHitRate);
  const outTokSPrevAvailable = isFiniteNumber(summary.outTokSPrev) && summary.outTokSPrev > 0;
  const genTpsAvailable = isFiniteNumber(summary.genTpsP50) && summary.genTpsP50 > 0;
  const reqMinPrevAvailable = isFiniteNumber(summary.reqMinPrev) && summary.reqMinPrev > 0;

  const outSubtitle = outTokSPrevAvailable
    ? `prev minute ${fmtTok(summary.outTokSPrev)}${deltaText(summary.outTokSDeltaPct)}`
    : genTpsAvailable
      ? `writing speed ${fmtTok(summary.genTpsP50)} p50`
      : "output tokens per second";
  const reqSubtitle = reqMinPrevAvailable
    ? `prev minute ${fmtInt(summary.reqMinPrev)}${deltaText(summary.reqMinDeltaPct)}`
    : "requests in the last minute";
  const costSubtitle = costAvailable
    ? `window ${fmtMoney(summary.costWindowEst)} - cache ${cacheAvailable ? fmtPct(summary.cacheHitRate, 0) : "-"}`
    : "no priced requests yet";

  return (
    <div className="relative grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-5" role="group" aria-label="Live usage summary">
      <Crosshairs />
      <StatTile
        label={
          <Link href="/dashboard/sessions" className="underline-offset-2 hover:text-w-90 hover:underline">
            Running sessions
          </Link>
        }
        value={fmtInt(summary.runningSessions)}
        subtitle={`${fmtInt(summary.idleSessions)} idle - ${fmtInt(summary.inFlight)} in flight`}
        active={paused}
        className="min-w-0"
      />

      <StatTile label="Output tok/s" value={fmtTok(outTokSDisplay)} subtitle={outSubtitle} className="min-w-0" />

      <StatTile label="Requests/min" value={fmtInt(reqMinDisplay)} subtitle={reqSubtitle} className="min-w-0" />

      <StatTile
        label={
          <Link href="/dashboard/usage?tab=errors" className="underline-offset-2 hover:text-w-90 hover:underline">
            Errors {minutes}m
          </Link>
        }
        value={<span className={cn(errorRateTone, "transition-[color] duration-150 ease-terminal")}>{fmtInt(errorCount)}</span>}
        subtitle={`${fmtPct(errorRate, 1)} of ${fmtInt(errorTotal)} requests`}
        className="min-w-0"
      />

      <StatTile
        label="Cost/min est."
        value={costAvailable ? fmtMoney(summary.costPerMinEst) : "-"}
        subtitle={costSubtitle}
        className="min-w-0 sm:col-span-2 lg:col-span-1"
      />
    </div>
  );
}

export default KpiStrip;
