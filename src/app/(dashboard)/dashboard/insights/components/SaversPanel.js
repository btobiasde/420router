"use client";

import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import { fmtUsd, fmtInt, fmtTokens, SAVER_LABELS } from "../format";

export default function SaversPanel({ totals }) {
  const measured = [
    { key: "cache", label: "Prompt cache", value: totals.saved.cache, note: `${fmtTokens(totals.tokens.cacheRead)} tokens read from cache` },
    { key: "rewrite", label: "Model rules", value: totals.saved.rewrite, note: "Price difference requested vs. served model" },
    { key: "rtk", label: "RTK filters", value: totals.saved.rtk, note: `~${fmtTokens(totals.estimates.rtkTokens)} tokens, estimated from bytes` },
    { key: "headroom", label: "Headroom", value: totals.saved.headroom, note: `${fmtTokens(totals.estimates.headroomTokens)} tokens removed` },
  ];
  const unmeasured = Object.entries(totals.savers || {})
    .filter(([k]) => !["rtk", "headroom"].includes(k))
    .sort((a, b) => b[1] - a[1]);

  return (
    <Card title="Where The Savings Come From">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {measured.map((m) => (
          <div key={m.key} className="flex min-w-0 flex-col gap-0.5 border border-w-10 bg-well px-3 py-2.5">
            <span className="ui-kicker">{m.label}</span>
            <span className={`font-mono text-[18px] tabular-nums ${m.value < 0 ? "text-danger" : "text-w-80"}`}>{fmtUsd(m.value)}</span>
            <span className="truncate text-[11px] text-muted" title={m.note}>{m.note}</span>
          </div>
        ))}
      </div>
      {unmeasured.length > 0 && (
        <div className="flex flex-col gap-1.5 border-t border-w-8 pt-3">
          <span className="text-xs text-muted">
            Active on requests, no measurable dollar value (they change model behavior, not token counts directly):
          </span>
          <div className="flex flex-wrap gap-1.5">
            {unmeasured.map(([k, n]) => (
              <span key={k} className="border border-w-8 bg-surface px-2 py-0.5 text-[11px] text-w-90">
                {SAVER_LABELS[k] || k} <span className="tabular-nums text-muted">· {fmtInt(n)} req</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

SaversPanel.propTypes = { totals: PropTypes.object.isRequired };
