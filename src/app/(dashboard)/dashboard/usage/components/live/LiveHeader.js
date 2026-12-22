"use client";

import { Badge, Button, SegmentedControl, Spinner } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { fmtAgo, fmtClock } from "./useLiveUsage";

const MINUTES_OPTIONS = [
  { value: 15, label: "15m" },
  { value: 60, label: "60m" },
  { value: 120, label: "120m" },
];

function statusOf({ paused, error, stale }) {
  const hasError = Boolean(error);
  const hasStale = Boolean(stale) && !paused;
  const text = paused
    ? "Paused"
    : hasError
      ? "Live feed unavailable"
      : hasStale
        ? "Stale - reconnecting"
        : "Live";
  const tone = paused ? "bg-faint" : hasError || hasStale ? "bg-warning" : "bg-highlight live-dot";
  return { text, tone, hasError, hasStale };
}

export function LiveStatus({ paused, stale, error, lastSuccessAt, now, connected, dataSince }) {
  const { text, tone, hasError, hasStale } = statusOf({ paused, error, stale });
  const sinceDate = dataSince ? new Date(dataSince) : null;
  const sinceTitle =
    sinceDate && !Number.isNaN(sinceDate.getTime())
      ? `Tracking since ${fmtClock(sinceDate.toISOString())} - data starts here for the selected window`
      : undefined;
  const updatedTitle = Number.isFinite(lastSuccessAt)
    ? `Last successful update at ${fmtClock(new Date(lastSuccessAt).toISOString())}`
    : undefined;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" title={sinceTitle}>
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal motion-reduce:animate-none motion-reduce:transition-none",
          tone
        )}
      />
      <span
        className={cn(
          "text-xs font-semibold tracking-tight",
          paused ? "text-faint" : hasError || hasStale ? "text-warning" : "text-highlight"
        )}
      >
        {text}
      </span>
      {hasStale && !hasError ? (
        <Badge variant="warning" size="sm" className="fade-in shrink-0 whitespace-nowrap motion-reduce:animate-none">
          Stale
        </Badge>
      ) : null}
      <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted tabular-nums" title={updatedTitle}>
        <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[14px] text-faint">schedule</span>
        <span className="min-w-0">
          Updated <span className="font-medium text-w-90">{fmtAgo(lastSuccessAt, now)}</span>
        </span>
      </span>
      {typeof connected === "boolean" ? (
        <span
          className="hidden text-[11px] text-faint sm:inline"
          title={connected ? "Live request feed (SSE): on while the realtime stream is connected" : "Live request feed (SSE) disconnected - activity below updates from polling"}
        >
          <span aria-hidden="true">{connected ? "feed on" : "feed polling"}</span>
        </span>
      ) : null}
    </div>
  );
}

export function LiveActions({ minutes, onMinutesChange, paused, onTogglePaused, onRefresh, refreshing }) {
  const refreshTitle = refreshing
    ? "Refreshing live usage now"
    : "Refresh now - fetch the latest live usage immediately";
  const pauseTitle = paused ? "Resume live updates and refresh" : "Pause live updates - values stay visible";

  return (
    <>
      <SegmentedControl
        options={MINUTES_OPTIONS}
        value={minutes}
        onChange={onMinutesChange}
        size="sm"
        aria-label="Live window"
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        icon={paused ? "play_arrow" : "pause"}
        aria-pressed={paused}
        aria-label={paused ? "Resume live updates" : "Pause live updates"}
        title={pauseTitle}
        onClick={onTogglePaused}
      >
        {paused ? "Resume" : "Pause"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={refreshing ? "Refreshing live usage" : "Refresh now"}
        aria-disabled={refreshing || undefined}
        title={refreshTitle}
        onClick={onRefresh}
        className={cn("motion-reduce:transition-none", refreshing && "cursor-wait")}
      >
        {refreshing ? (
          <Spinner size="sm" />
        ) : (
          <span aria-hidden="true" className="material-symbols-outlined -ms-0.5 text-[16px]">refresh</span>
        )}
      </Button>
    </>
  );
}
