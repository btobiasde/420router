"use client";

import { useMemo, useState } from "react";
import PropTypes from "prop-types";
import dynamic from "next/dynamic";
import { Card, EmptyState, SegmentedControl, Skeleton } from "@/shared/components/ui";
import { formatCompact, formatInt, formatTime, formatUsd } from "@/shared/utils/format";

function PlotSkeleton() {
  return (
    <div className="flex h-full flex-col gap-2" role="status" aria-busy="true">
      <span className="sr-only">Loading chart</span>
      <Skeleton className="w-full flex-1" />
      <div className="flex items-center justify-between">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-3 w-16" />
      </div>
    </div>
  );
}

const OverviewPlot = dynamic(() => import("./OverviewPlot"), { ssr: false, loading: PlotSkeleton });

const MODES = [
  { value: "requests", label: "Requests" },
  { value: "tokens", label: "Tokens" },
  { value: "cost", label: "Cost" },
  { value: "failed", label: "Failed" },
];

const CONFIG = {
  requests: { key: "requests", label: "Requests", color: "var(--color-series-1, #34e3a0)", format: (v) => formatInt(v), axis: (v) => formatCompact(v) },
  tokens: { key: "tokens", label: "Tokens", color: "var(--color-series-2, oklch(74.6% 0.153 232.66))", format: (v) => formatInt(v), axis: (v) => formatCompact(v) },
  cost: { key: "cost", label: "Cost", color: "var(--color-series-4, oklch(87.9% 0.169 91.605))", format: (v) => formatUsd(v), axis: (v) => formatUsd(v) },
  failed: { key: "failed", label: "Failed attempts", color: "var(--color-danger)", format: (v) => formatInt(v), axis: (v) => formatCompact(v) },
};

function hourLabel(iso) {
  return formatTime(iso);
}

export default function OverviewChart({ series, loading }) {
  const [mode, setMode] = useState("requests");
  const cfg = CONFIG[mode] || CONFIG.requests;

  const rows = useMemo(() => {
    if (!Array.isArray(series)) return [];
    return series.map((point) => ({
      t: point?.t ?? null,
      label: hourLabel(point?.t),
      requests: Number(point?.requests) || 0,
      tokens: Number(point?.tokens) || 0,
      cost: Number(point?.cost) || 0,
      failed: Number(point?.failed) || 0,
    }));
  }, [series]);

  const hasData = rows.some((row) => row[cfg.key] > 0);

  return (
    <Card
      title="Last 24 hours"
      padding="none"
      action={<SegmentedControl options={MODES} value={mode} onChange={setMode} size="sm" />}
    >
      <div className="p-4">
        {loading ? (
          <div className="h-56 w-full sm:h-64"><PlotSkeleton /></div>
        ) : !hasData ? (
          <EmptyState
            icon="bar_chart"
            title="No data"
            description="No tracked requests in the last 24 hours. New traffic appears here within a minute."
          />
        ) : (
          <div
            role="img"
            aria-label={`${cfg.label} per hour over the last 24 hours`}
            className="h-56 w-full sm:h-64"
          >
            <OverviewPlot rows={rows} config={cfg} />
          </div>
        )}
      </div>
    </Card>
  );
}

OverviewChart.propTypes = {
  series: PropTypes.array,
  loading: PropTypes.bool,
};
