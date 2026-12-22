"use client";

import PropTypes from "prop-types";
import { Badge, EmptyState } from "@/shared/components/ui";

export default function TestResults({ results }) {
  if (results.error && !results.results) {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center">
        <span className="material-symbols-outlined text-[24px] text-danger">error</span>
        <p className="text-[13px] text-danger">{results.error}</p>
      </div>
    );
  }

  const { summary, mode } = results;
  const items = results.results || [];
  const modeLabel =
    {
      oauth: "OAuth",
      free: "Free",
      apikey: "API Key",
      provider: "Provider",
      all: "All",
    }[mode] || mode;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {summary && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] sm:gap-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">{`// ${modeLabel} TEST`}</span>
          <Badge variant="highlight" size="sm" dot>
            {summary.passed} passed
          </Badge>
          {summary.failed > 0 && (
            <Badge variant="danger" size="sm" dot>
              {summary.failed} failed
            </Badge>
          )}
          <span className="font-mono text-[11px] text-muted sm:ml-auto">{summary.total} tested</span>
        </div>
      )}
      {items.length > 0 && (
        <div className="border border-w-10">
          {items.map((r, i) => (
            <div
              key={r.connectionId || i}
              className="flex min-w-0 flex-wrap items-center gap-2 border-b border-w-5 px-3 py-2 text-[12px] last:border-b-0 sm:flex-nowrap"
            >
              <span
                className={`material-symbols-outlined text-[16px] ${r.valid ? "text-highlight" : "text-danger"}`}
              >
                {r.valid ? "check_circle" : "error"}
              </span>
              <div className="min-w-0 flex-[1_1_160px]">
                <span className="block truncate text-foreground sm:inline">{r.connectionName}</span>
                <span className="block truncate font-mono text-[11px] text-muted sm:ml-1.5 sm:inline">({r.provider})</span>
              </div>
              {r.latencyMs !== undefined && (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">{r.latencyMs}ms</span>
              )}
              <Badge variant={r.valid ? "highlight" : "danger"} size="sm">
                {r.valid ? "OK" : r.diagnosis?.type || "ERROR"}
              </Badge>
            </div>
          ))}
        </div>
      )}
      {items.length === 0 && (
        <EmptyState icon="inbox" title="No results" description="No active connections found for this group." />
      )}
    </div>
  );
}

TestResults.propTypes = {
  results: PropTypes.shape({
    mode: PropTypes.string,
    results: PropTypes.array,
    summary: PropTypes.shape({
      total: PropTypes.number,
      passed: PropTypes.number,
      failed: PropTypes.number,
    }),
    error: PropTypes.string,
  }).isRequired,
};
