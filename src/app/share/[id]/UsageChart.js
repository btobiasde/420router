"use client";

import { useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_TICK } from "@/app/(dashboard)/dashboard/insights/components/chartStyle";
import { Card, SegmentedControl } from "@/shared/components/ui";
import { formatCompact, formatInt, formatTime, formatUsd } from "@/shared/utils/format";
import { OTHER_COLOR, slotColor } from "./colors";

const METRICS = [
  { value: "cost", label: "Cost" },
  { value: "tokens", label: "Tokens" },
  { value: "requests", label: "Requests" },
];
const usdTick = (value) => (Number.isInteger(value) ? `$${formatCompact(value)}` : formatUsd(value));
const FORMAT = {
  cost: { value: formatUsd, axis: usdTick },
  tokens: { value: formatInt, axis: formatCompact },
  requests: { value: formatInt, axis: formatCompact },
};
const MAX_BAR_PX = 24;
const SEGMENT_GAP_PX = 2;
const OTHER_KEY = "other";

function pointLabel(iso, bucket, long = false) {
  const day = (timeZone) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone });
  if (bucket === "day") return long ? `${day("UTC")} (UTC)` : day("UTC");
  return long ? `${day()}, ${formatTime(iso)}` : formatTime(iso);
}

function Swatch({ color }) {
  return <span aria-hidden="true" className="size-2 shrink-0" style={{ backgroundColor: color }} />;
}

Swatch.propTypes = { color: PropTypes.string.isRequired };

function ChartTooltip({ active, payload, parts, bucket, format }) {
  const row = active ? payload?.[0]?.payload : null;
  if (!row) return null;
  const shown = parts.filter((part) => row[part.key] > 0);
  return (
    <div className="min-w-[200px] border border-w-16 bg-surface-2 px-3 py-2.5 text-[12px] shadow-[var(--shadow-popup)]">
      <p className="mb-2 font-mono text-[11px] text-muted">{pointLabel(row.t, bucket, true)}</p>
      {shown.map((part) => (
        <p key={part.key} className="flex items-center gap-2 py-0.5 text-w-80">
          <Swatch color={part.color} />
          <span className="min-w-0 flex-1 truncate">{part.name}</span>
          <span className="pl-4 font-mono tabular-nums text-foreground">{format(row[part.key])}</span>
        </p>
      ))}
      <p className="mt-1.5 flex justify-between border-t border-w-10 pt-1.5 text-w-80">
        Total<span className="font-mono tabular-nums text-foreground">{format(row.total)}</span>
      </p>
    </div>
  );
}

ChartTooltip.propTypes = {
  active: PropTypes.bool,
  payload: PropTypes.array,
  parts: PropTypes.array.isRequired,
  bucket: PropTypes.string.isRequired,
  format: PropTypes.func.isRequired,
};

export default function UsageChart({ usage, slots }) {
  const [metric, setMetric] = useState("cost");
  const { series, seriesModels, bucket } = usage;
  const format = FORMAT[metric];

  const parts = useMemo(() => [
    ...seriesModels.map((name, index) => ({ key: `m${index}`, name, color: slotColor(slots[name]) })),
    ...(series.some((point) => point.other.requests > 0) ? [{ key: OTHER_KEY, name: "Other models", color: OTHER_COLOR }] : []),
  ], [series, seriesModels, slots]);

  const rows = useMemo(() => series.map((point) => ({
    t: point.t,
    label: pointLabel(point.t, bucket),
    total: point[metric],
    [OTHER_KEY]: point.other[metric],
    ...Object.fromEntries(seriesModels.map((name, index) => [`m${index}`, point.models[name]?.[metric] || 0])),
  })), [series, seriesModels, bucket, metric]);

  return (
    <Card
      title={bucket === "hour" ? "Usage per hour" : "Usage per day"}
      padding="none"
      action={<SegmentedControl size="sm" options={METRICS} value={metric} onChange={setMetric} />}
    >
      <figure aria-label={`${metric} by model, ${bucket === "hour" ? "per hour" : "per day"}`} className="flex flex-col gap-3 p-4">
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--color-w-5)" vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={20} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={format.axis} width={56} allowDecimals={metric === "cost"} />
              <Tooltip
                cursor={{ fill: "var(--color-w-5)" }}
                isAnimationActive={false}
                content={<ChartTooltip parts={parts} bucket={bucket} format={format.value} />}
              />
              {parts.map((part) => (
                <Bar
                  key={part.key}
                  dataKey={part.key}
                  stackId="usage"
                  fill={part.color}
                  stroke="var(--color-background)"
                  strokeWidth={SEGMENT_GAP_PX}
                  maxBarSize={MAX_BAR_PX}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-w-70">
          {parts.map((part) => (
            <span key={part.key} className="flex min-w-0 items-center gap-1.5"><Swatch color={part.color} /><span className="truncate">{part.name}</span></span>
          ))}
          {bucket === "day" ? <span className="ml-auto font-mono text-[11px] text-muted">Days in UTC</span> : null}
        </figcaption>
      </figure>
    </Card>
  );
}

UsageChart.propTypes = { usage: PropTypes.object.isRequired, slots: PropTypes.object.isRequired };
