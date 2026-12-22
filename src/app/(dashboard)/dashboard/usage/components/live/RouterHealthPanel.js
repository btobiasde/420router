"use client";

import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import Badge from "@/shared/components/Badge";
import Tooltip from "@/shared/components/Tooltip";
import { Skeleton } from "@/shared/components/Loading";
import { fmtInt, fmtMs, fmtClock, Sparkline, useTweenedNumber } from "./useLiveUsage";
import { CPU_HOT_PCT, LOOP_LAG_SLOW_MS } from "../../../sessions/speed";

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function clampedPct(n) {
  if (!isFiniteNumber(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

function fmtUptimeParts(uptimeS) {
  if (!isFiniteNumber(uptimeS) || uptimeS < 0) return null;
  const total = Math.floor(uptimeS);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return { days, hours, minutes, seconds };
}

function fmtUptime(uptimeS) {
  const p = fmtUptimeParts(uptimeS);
  if (!p) return "-";
  if (p.days > 0) return `${p.days}d ${p.hours}h`;
  if (p.hours > 0) return `${p.hours}h ${p.minutes}m`;
  if (p.minutes > 0) return `${p.minutes}m ${p.seconds}s`;
  return `${p.seconds}s`;
}

function fmtUptimeFull(uptimeS) {
  const p = fmtUptimeParts(uptimeS);
  if (!p) return "-";
  return `${p.days}d ${p.hours}h ${p.minutes}m ${p.seconds}s`;
}

function MetricLabel({ id, label, tip }) {
  const descId = id ? `${id}-desc` : undefined;
  return (
    <Tooltip text={tip}>
      <span
        tabIndex={0}
        role="img"
        aria-describedby={descId}
        className="group cursor-help text-[12px] text-muted underline decoration-dotted underline-offset-4 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 group-hover:text-w-90"
      >
        {label}
      </span>
      {id ? (
        <span id={descId} className="sr-only">
          {tip}
        </span>
      ) : null}
    </Tooltip>
  );
}

MetricLabel.propTypes = { id: PropTypes.string, label: PropTypes.string.isRequired, tip: PropTypes.string.isRequired };

function LagRow({ label, value, displayValue, maxValue, displayWidthValue }) {
  const widthValue = isFiniteNumber(displayWidthValue) ? displayWidthValue : value;
  const width = isFiniteNumber(widthValue) && isFiniteNumber(maxValue) && maxValue > 0 ? Math.min(100, (widthValue / maxValue) * 100) : 0;
  const stressed = isFiniteNumber(value) && value >= LOOP_LAG_SLOW_MS;
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-7 shrink-0 text-[11px] tabular-nums text-muted">{label}</span>
      <span className="h-1.5 min-w-0 flex-1 overflow-hidden bg-w-10" aria-hidden="true">
        <span
          className="block h-full bg-info transition-[width] duration-[450ms] ease-out motion-reduce:transition-none"
          style={{ width: `${width}%` }}
        />
      </span>
      <span className={`w-12 shrink-0 text-right text-[12px] font-medium tabular-nums ${stressed ? "text-warning" : "text-w-90"}`}>{displayValue}</span>
    </div>
  );
}

LagRow.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.number,
  displayValue: PropTypes.string.isRequired,
  maxValue: PropTypes.number,
  displayWidthValue: PropTypes.number,
};

export function RouterHealthPanel({ router, drain, cpuHistory }) {
  const cpuPct = router?.cpuPct ?? null;
  const cpuAvg = router?.cpuPctAvg1m ?? null;
  const heapMb = router?.heapMb ?? null;
  const rssMb = router?.rssMb ?? null;
  const lagP50 = router?.loopLagP50Ms ?? null;
  const lagP99 = router?.loopLagP99Ms ?? null;
  const lagMax = router?.loopLagMaxMs ?? null;
  const uptimeS = router?.uptimeS ?? null;

  const cpuDisplay = useTweenedNumber(cpuPct);
  const heapDisplay = useTweenedNumber(heapMb);
  const rssDisplay = useTweenedNumber(rssMb);
  const lagP50Display = useTweenedNumber(lagP50);
  const lagP99Display = useTweenedNumber(lagP99);
  const lagMaxDisplay = useTweenedNumber(lagMax);

  const draining = Boolean(drain?.draining);
  const drainSince = drain?.drainStartedAt != null ? fmtClock(drain.drainStartedAt) : "-";
  const drainInFlightText = isFiniteNumber(drain?.inFlight) ? ` ${fmtInt(drain.inFlight)} requests in flight.` : "";
  const drainTip = `Draining since ${drainSince}.${drainInFlightText}`;
  let drainBadge = null;
  if (draining) {
    drainBadge = (
      <Tooltip text={drainTip}>
        <span
          tabIndex={0}
          className="inline-flex focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
        >
          <Badge variant="warning" size="sm" dot>
            Draining
          </Badge>
          <span className="sr-only">{drainTip}</span>
        </span>
      </Tooltip>
    );
  }

  if (!router) {
    return (
      <Card title="Router" icon="router" action={drainBadge}>
        <div className="flex flex-col gap-4" aria-busy="true">
          <span className="sr-only">Loading router health</span>
          <div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <Skeleton className="h-3 w-10 motion-reduce:animate-none" />
                <Skeleton className="mt-1.5 h-[11px] w-20 motion-reduce:animate-none" />
              </div>
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-5 w-[72px] shrink-0 motion-reduce:animate-none" />
                <Skeleton className="h-4 w-10 motion-reduce:animate-none" />
              </div>
            </div>
            <Skeleton className="mt-2 h-1.5 w-full motion-reduce:animate-none" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-3 w-14 motion-reduce:animate-none" />
            <Skeleton className="h-3.5 w-32 motion-reduce:animate-none" />
          </div>
          <div className="flex flex-col gap-2">
            <Skeleton className="h-3 w-24 motion-reduce:animate-none" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-2.5">
                <Skeleton className="h-3 w-7 motion-reduce:animate-none" />
                <Skeleton className="h-1.5 flex-1 motion-reduce:animate-none" />
                <Skeleton className="h-3.5 w-12 motion-reduce:animate-none" />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-3 w-12 motion-reduce:animate-none" />
            <Skeleton className="h-3.5 w-14 motion-reduce:animate-none" />
          </div>
        </div>
      </Card>
    );
  }

  const sparkValues = (Array.isArray(cpuHistory) ? cpuHistory.slice(-60) : []).filter((v) => isFiniteNumber(v));
  const sparkPeak = sparkValues.length ? Math.max(...sparkValues) : null;
  const lagValues = [lagP50, lagP99, lagMax].filter((v) => isFiniteNumber(v));
  const lagMaxValue = lagValues.length ? Math.max(...lagValues) : null;
  const hasAnyMetric = [cpuPct, cpuAvg, heapMb, rssMb, lagP50, lagP99, lagMax, uptimeS].some((v) => isFiniteNumber(v));

  const cpuText = isFiniteNumber(cpuPct) ? `${fmtInt(cpuDisplay)}%` : "-";
  const avgText = isFiniteNumber(cpuAvg) ? `${fmtInt(cpuAvg)}%` : "-";
  const heapText = isFiniteNumber(heapMb) ? `${fmtInt(heapDisplay)} MB` : "-";
  const rssText = isFiniteNumber(rssMb) ? `${fmtInt(rssDisplay)} MB` : "-";

  const cpuTipParts = [`Router process CPU at ${cpuText}, 1-minute average ${avgText}.`];
  if (sparkPeak !== null) cpuTipParts.push(`Peak in the sampled history ${fmtInt(sparkPeak)}% across ${sparkValues.length} samples.`);
  cpuTipParts.push("Sustained values near 100% leave little headroom for requests.");
  const cpuTip = cpuTipParts.join(" ");

  const memoryTip = `Heap is memory held by live objects; RSS is the total process footprint. Heap ${heapText}, RSS ${rssText}.`;
  const lagTip = "Time the router process spent blocked between events, measured over the last 60 seconds. Above 100 ms, incoming requests queue behind the block.";
  const uptimeTip = `Router process has been running for ${fmtUptimeFull(uptimeS)}.`;

  const cpuClampedDisplay = clampedPct(cpuDisplay);
  const cpuBarWidth = isFiniteNumber(cpuPct) ? cpuClampedDisplay : 0;

  return (
    <Card title="Router" icon="router" action={drainBadge}>
      {!hasAnyMetric ? (
        <div className="fade-in flex flex-col items-center gap-2 py-6 text-center motion-reduce:animate-none">
          <span className="flex size-9 items-center justify-center bg-w-10 text-foreground" aria-hidden="true">
            <span className="material-symbols-outlined text-[18px]">monitoring</span>
          </span>
          <p className="text-[12px] font-medium text-w-90">No router data yet</p>
          <p className="max-w-56 text-[11px] leading-snug text-muted">Metrics appear after the first sample, about 10 seconds after startup.</p>
        </div>
      ) : (
        <>
          <Card.Row className="group hover:bg-transparent">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <MetricLabel id="router-cpu" label="CPU" tip={cpuTip} />
                <span className="block text-[11px] tabular-nums text-muted">avg 1m {avgText}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <Sparkline values={sparkValues} color="var(--color-foreground)" width={72} height={20} />
                <span className={`min-w-[3ch] text-right text-[13px] font-medium tabular-nums ${isFiniteNumber(cpuPct) && cpuPct >= CPU_HOT_PCT ? "text-warning" : "text-w-90"}`}>{cpuText}</span>
              </div>
            </div>
            <div
              className="mt-2 h-1.5 w-full overflow-hidden bg-w-10"
              role="progressbar"
              aria-label="CPU percent"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isFiniteNumber(cpuPct) ? Math.round(cpuClampedDisplay) : undefined}
              aria-valuetext={cpuText}
            >
              <div
                className="h-full bg-foreground transition-[width] duration-[450ms] ease-out motion-reduce:transition-none"
                style={{ width: `${cpuBarWidth}%` }}
              />
            </div>
          </Card.Row>

          <Card.Row className="group hover:bg-transparent">
            <div className="flex items-center justify-between gap-3">
              <MetricLabel id="router-memory" label="Memory" tip={memoryTip} />
              <span className="text-right text-[12px] font-medium tabular-nums text-w-90">
                Heap {heapText} <span className="font-normal text-faint" aria-hidden="true">·</span> RSS {rssText}
              </span>
            </div>
          </Card.Row>

          <Card.Row className="group hover:bg-transparent">
            <MetricLabel id="router-lag" label="Event loop lag" tip={lagTip} />
            <div className="mt-1.5 flex flex-col gap-1.5">
              <LagRow label="p50" value={lagP50} displayValue={isFiniteNumber(lagP50) ? fmtMs(lagP50Display) : "-"} maxValue={lagMaxValue} displayWidthValue={lagP50Display} />
              <LagRow label="p99" value={lagP99} displayValue={isFiniteNumber(lagP99) ? fmtMs(lagP99Display) : "-"} maxValue={lagMaxValue} displayWidthValue={lagP99Display} />
              <LagRow label="max" value={lagMax} displayValue={isFiniteNumber(lagMax) ? fmtMs(lagMaxDisplay) : "-"} maxValue={lagMaxValue} displayWidthValue={lagMaxDisplay} />
            </div>
          </Card.Row>

          <Card.Row className="group hover:bg-transparent">
            <div className="flex items-center justify-between gap-3">
              <MetricLabel id="router-uptime" label="Uptime" tip={uptimeTip} />
              <span className="text-right text-[12px] font-medium tabular-nums text-w-90">
                <span aria-hidden="true">{fmtUptime(uptimeS)}</span>
                <span className="sr-only">{fmtUptimeFull(uptimeS)}</span>
              </span>
            </div>
          </Card.Row>
        </>
      )}
    </Card>
  );
}

RouterHealthPanel.propTypes = {
  router: PropTypes.object,
  drain: PropTypes.object,
  cpuHistory: PropTypes.arrayOf(PropTypes.number),
};

export default RouterHealthPanel;
