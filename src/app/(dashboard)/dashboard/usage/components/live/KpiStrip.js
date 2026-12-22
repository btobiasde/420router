"use client";

import Link from "next/link";
import { Skeleton } from "@/shared/components/Loading";
import StatTile from "@/shared/components/StatTile";
import Crosshairs from "@/shared/components/Crosshairs";
import { cn } from "@/shared/utils/cn";
import { DeltaBadge, Sparkline, fmtInt, fmtMoney, fmtPct, fmtTok, useTweenedNumber } from "./useLiveUsage";

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function spokenDelta(deltaPct) {
  if (!isFiniteNumber(deltaPct)) return ", no comparison to previous minute available";
  const rounded = Math.abs(Math.round(deltaPct));
  if (deltaPct > 0.05) return `, up ${rounded} percent from the previous minute`;
  if (deltaPct < -0.05) return `, down ${rounded} percent from the previous minute`;
  return ", unchanged from the previous minute";
}

const LIVE_SLOTS_MIN = 8;

function LiveSlots({ running }) {
  const filled = Math.max(running || 0, 0);
  const count = Math.max(filled, LIVE_SLOTS_MIN);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end gap-0.5" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <span
            key={i}
            className={cn("h-[30px] w-[14px] border", i < filled ? "border-highlight bg-highlight" : "border-w-24 bg-transparent")}
          />
        ))}
      </div>
      <span className="font-mono text-[11px] text-muted">{fmtInt(filled)} {filled === 1 ? "agent" : "agents"} running</span>
    </div>
  );
}

function TileDelta({ deltaPct, idle }) {
  if (idle) return <span className="font-mono text-[11px] text-muted">idle</span>;
  if (!isFiniteNumber(deltaPct)) return null;
  return <DeltaBadge deltaPct={deltaPct} />;
}

export function KpiStrip({ summary, series, paused, minutes = 60 }) {
  const buckets = Array.isArray(series) ? series : [];
  const lastBuckets = (key) => {
    if (buckets.length === 0) return null;
    const values = buckets.slice(-5).map((b) => (b && isFiniteNumber(b[key]) ? b[key] : 0));
    while (values.length < 5) values.unshift(0);
    return values.some((v) => v > 0) ? values : null;
  };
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
  const errorRateTone = errorRate >= 0.05 ? "text-danger" : errorRate >= 0.01 ? "text-warning" : "text-w-90";
  const costAvailable = isFiniteNumber(summary.costPerMinEst);
  const cacheAvailable = isFiniteNumber(summary.cacheHitRate);
  const outTokSPrevAvailable = isFiniteNumber(summary.outTokSPrev) && summary.outTokSPrev > 0;
  const genTpsAvailable = isFiniteNumber(summary.genTpsP50) && summary.genTpsP50 > 0;
  const reqMinPrevAvailable = isFiniteNumber(summary.reqMinPrev) && summary.reqMinPrev > 0;
  const running = isFiniteNumber(summary.runningSessions) ? summary.runningSessions : 0;
  const idle = running === 0 && !paused;

  return (
    <div className="relative grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-5" role="group" aria-label="Live usage summary">
      <Crosshairs />
      <StatTile
        label="Running sessions"
        value={fmtInt(summary.runningSessions)}
        subtitle={`+ ${fmtInt(summary.idleSessions)} idle - ${fmtInt(summary.inFlight)} in flight`}
        active={paused}
        className="min-w-0"
      >
        <div className="mt-2 flex flex-col gap-1">
          <Link
            href="/dashboard/sessions"
            className="self-start text-[11px] font-medium text-muted underline-offset-2 hover:text-foreground hover:underline"
            aria-label={`Running sessions: ${fmtInt(summary.runningSessions)}, ${fmtInt(summary.idleSessions)} idle, ${fmtInt(summary.inFlight)} in flight. Open sessions page.`}
          >
            Open sessions
          </Link>
          <LiveSlots running={summary.runningSessions} />
        </div>
      </StatTile>

      <StatTile
        label="Output tok/s"
        value={fmtTok(outTokSDisplay)}
        subtitle={
          <>
            {genTpsAvailable ? <span>gen {fmtTok(summary.genTpsP50)} tok/s p50</span> : null}
            {genTpsAvailable ? <span className="text-faint"> - </span> : null}
            {outTokSPrevAvailable ? <span>prev {fmtTok(summary.outTokSPrev)} tok/s</span> : <span>no previous-minute baseline</span>}
          </>
        }
        className="min-w-0"
      >
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <TileDelta deltaPct={summary.outTokSDeltaPct} idle={running === 0 && !(summary.outTokS > 0)} />
          {lastBuckets("outTokS") ? (
            <span className="ml-auto"><Sparkline values={lastBuckets("outTokS")} color="var(--color-foreground)" /></span>
          ) : null}
        </div>
      </StatTile>

      <StatTile
        label="Requests/min"
        value={fmtInt(reqMinDisplay)}
        subtitle={
          reqMinPrevAvailable ? <span>prev {fmtInt(summary.reqMinPrev)}/min</span> : <span>no previous-minute baseline</span>
        }
        className="min-w-0"
      >
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <TileDelta deltaPct={summary.reqMinDeltaPct} idle={running === 0 && !(summary.reqMin > 0)} />
          {lastBuckets("reqMin") ? (
            <span className="ml-auto"><Sparkline values={lastBuckets("reqMin")} color="var(--color-foreground)" /></span>
          ) : null}
        </div>
      </StatTile>

      <StatTile
        label={`Errors ${minutes}m`}
        value={<span className={cn(errorRateTone, "transition-[color] duration-150 ease-terminal")}>{fmtInt(errorCount)}</span>}
        subtitle={
          <>
            <span className={errorRateTone}>{fmtPct(errorRate, 1)}</span> <span>error rate - {fmtInt(errors.total)} total in window</span>
          </>
        }
        className="min-w-0"
      >
        <Link
          href="/dashboard/usage?tab=errors"
          className="mt-1 self-start text-[11px] font-medium text-muted underline-offset-2 hover:text-foreground hover:underline"
          aria-label={`Errors ${fmtInt(errorCount)} in the last ${minutes} minutes, error rate ${fmtPct(errorRate, 1)}, out of ${fmtInt(errors.total)} total requests. Open the Errors tab.`}
        >
          Open failed attempts
        </Link>
      </StatTile>

      <StatTile
        label="Cost/min est."
        value={costAvailable ? fmtMoney(summary.costPerMinEst) : "-"}
        subtitle={
          <>
            <span>{costAvailable ? `est. - window ${fmtMoney(summary.costWindowEst)}` : "no priced requests yet"}</span>
            <span className="text-faint"> - </span>
            <span>{cacheAvailable ? `${fmtPct(summary.cacheHitRate, 0)} cache hit rate` : "cache -"}</span>
          </>
        }
        className="min-w-0 sm:col-span-2 lg:col-span-1"
      />
    </div>
  );
}

export default KpiStrip;
