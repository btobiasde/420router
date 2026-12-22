"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import SegmentedControl from "@/shared/components/SegmentedControl";
import EmptyState from "@/shared/components/EmptyState";
import { fmtPct, fmtUsd, fmtInt } from "../format";

const VIEWS = [
  { value: "model", label: "By model" },
  { value: "endpoint", label: "By endpoint" },
];
const MAX_ROWS = 8;
const LOW_HIT_RATE = 0.6;

export default function CacheBreakdown({ byModel, byEndpoint }) {
  const [view, setView] = useState("model");
  const rows = (view === "model" ? byModel : byEndpoint).filter((r) => r.requests > 0).slice(0, MAX_ROWS);

  return (
    <Card title="Cache Hit Rate" padding="none" action={<SegmentedControl options={VIEWS} value={view} onChange={setView} size="sm" />}>
      {!rows.length ? (
        <div className="p-4">
          <EmptyState icon="cached" title="No data" description="No data for this period." />
        </div>
      ) : (
        <div className="p-4">
        <ul className="flex flex-col gap-2.5">
          {rows.map((r) => {
            const low = r.cacheHitRate < LOW_HIT_RATE;
            return (
              <li key={r.key} className="flex min-w-0 flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate font-medium text-w-90" title={r.key}>{r.key}</span>
                  <span className="shrink-0 tabular-nums text-muted">
                    <span className={low ? "font-medium text-warning" : "text-w-90"}>{fmtPct(r.cacheHitRate)}</span>
                    {" · "}{fmtInt(r.requests)} req{" · "}{fmtUsd(r.saved.cache)} saved
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden bg-w-10" role="progressbar" aria-valuenow={Math.round(r.cacheHitRate * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.key} cache hit rate`}>
                  <div className={`h-full ${low ? "bg-warning" : "bg-highlight"}`} style={{ width: `${Math.min(100, r.cacheHitRate * 100)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
        </div>
      )}
    </Card>
  );
}

CacheBreakdown.propTypes = {
  byModel: PropTypes.array.isRequired,
  byEndpoint: PropTypes.array.isRequired,
};
