"use client";

import PropTypes from "prop-types";
import { resetInLabel } from "@/lib/access/limits.js";
import { Card } from "@/shared/components/ui";
import { formatCompact, formatInt, formatPercent, formatUsd } from "@/shared/utils/format";
import { cn } from "@/shared/utils/cn";
import { slotColor } from "./colors";

const PERIOD_LABELS = { day: "Daily", week: "Weekly", month: "Monthly" };
const MIX = [
  { key: "cachedTokens", label: "Cache read" },
  { key: "uncachedTokens", label: "New input" },
  { key: "cacheWriteTokens", label: "Cache write" },
  { key: "outputTokens", label: "Output" },
];
const WARN_PCT = 80;

function barColor(pct) {
  if (pct >= 100) return "bg-danger";
  return pct >= WARN_PCT ? "bg-warning" : "bg-highlight";
}

export function LimitsCard({ limits, nowMs }) {
  return (
    <Card title="Limits" padding="none">
      <ul className="divide-y divide-w-5">
        {limits.map((rule, index) => (
          <li key={`${rule.scope}|${rule.target}|${rule.period}|${index}`} className="flex flex-col gap-2 px-4 py-3">
            <span className="flex items-baseline justify-between gap-3 text-[13px] text-foreground">
              <span className="min-w-0 truncate">{PERIOD_LABELS[rule.period] || "Limit"}{rule.scope === "all" ? "" : `, ${rule.target}`}</span>
              <span className="shrink-0 font-mono text-[12px] text-w-80">{formatUsd(rule.used)} / {formatUsd(rule.amount)}</span>
            </span>
            <span className="h-1.5 bg-w-10"><span className={cn("block h-full", barColor(rule.pct))} style={{ width: `${Math.min(100, Math.max(0, rule.pct))}%` }} /></span>
            <span className="flex justify-between text-[12px] text-muted">
              <span>{rule.pct}% used</span>
              {rule.resetsAt ? <span>{resetInLabel(rule.resetsAt, nowMs)}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

LimitsCard.propTypes = { limits: PropTypes.array.isRequired, nowMs: PropTypes.number.isRequired };

export function TokenMixCard({ totals }) {
  const parts = MIX.map((part, index) => ({ ...part, value: totals[part.key], color: slotColor(index + 1) })).filter((part) => part.value > 0);
  const sum = parts.reduce((total, part) => total + part.value, 0);
  if (!sum) return null;
  return (
    <Card title="Token mix">
      <div className="flex h-2 gap-0.5" aria-hidden="true">
        {parts.map((part) => <span key={part.key} className="h-full min-w-0.5" style={{ flexGrow: part.value / sum, flexBasis: 0, backgroundColor: part.color }} />)}
      </div>
      <ul className="mt-3 flex flex-col gap-1.5">
        {parts.map((part) => (
          <li key={part.key} className="flex items-center gap-2 text-[13px] text-w-80">
            <span aria-hidden="true" className="size-2 shrink-0" style={{ backgroundColor: part.color }} />
            <span className="flex-1">{part.label}</span>
            <span className="font-mono text-[12px]" title={formatInt(part.value)}>{formatCompact(part.value)}</span>
            <span className="w-12 text-right font-mono text-[12px] text-muted">{formatPercent(part.value / sum)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

TokenMixCard.propTypes = { totals: PropTypes.object.isRequired };
