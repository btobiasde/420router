"use client";

import { useMemo, useState } from "react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import Card from "@/shared/components/Card";
import SegmentedControl from "@/shared/components/SegmentedControl";
import EmptyState from "@/shared/components/EmptyState";
import {
  AXIS_TICK, CHART_MODES, GRID_STROKE, SERIES_COLORS, TOOLTIP_STYLE,
  fmtAxisTime, fmtCost, fmtInt, fmtMetric, seriesColor,
} from "./format";

const METRIC_KEY = { tokens: "tokens", requests: "requests", cost: "cost" };
const ACTIVE_LIMIT = 6;

function ChartTooltip({ active, payload, label, metric, bucketMs }) {
  if (!active || !payload || !payload.length) return null;
  const rows = payload
    .filter((p) => Number(p.value) > 0)
    .sort((a, b) => Number(b.value) - Number(a.value));
  if (!rows.length) return null;
  return (
    <div className="min-w-[200px] border border-w-16 bg-surface-2 px-3 py-2 shadow-popup" style={TOOLTIP_STYLE}>
      <div className="mb-1.5 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
        {fmtAxisTime(label, Math.max(bucketMs, 24 * 60 * 60 * 1000))}
      </div>
      <div className="flex flex-col gap-1">
        {rows.map((p) => (
          <div key={p.dataKey} className="flex items-center justify-between gap-4 font-mono text-[12px] text-w-90">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="size-2 shrink-0" style={{ backgroundColor: p.color || p.stroke }} />
              <span className="truncate">{p.name}</span>
            </span>
            <span>{fmtMetric(metric, Number(p.value))}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ProvidersChart({ data, period }) {
  const [mode, setMode] = useState("tokens");
  const [hidden, setHidden] = useState(() => new Set());

  const metric = METRIC_KEY[mode] || "tokens";
  const seriesInfo = data?.seriesInfo || [];
  const raw = data?.series || [];
  const bucketMs = data?.bucketMs || 3600000;

  const byKey = useMemo(() => {
    const out = [];
    for (const info of seriesInfo) {
      let total = 0;
      const values = raw.map((p) => {
        const s = p.bySeries && p.bySeries[info.key];
        const v = s ? Number(s[metric]) || 0 : 0;
        total += v;
        return { t: p.t, v };
      });
      out.push({ ...info, total, values });
    }
    out.sort((a, b) => b.total - a.total);
    return out;
  }, [seriesInfo, raw, metric]);

  const active = useMemo(
    () => byKey.filter((s) => s.total > 0).slice(0, ACTIVE_LIMIT),
    [byKey]
  );

  const chartData = useMemo(
    () => raw.map((p, i) => {
      const row = { t: p.t };
      for (const s of active) row[s.key] = s.values[i] ? s.values[i].v : 0;
      return row;
    }),
    [raw, active]
  );

  const visible = active.filter((s) => !hidden.has(s.key));
  const colorByKey = useMemo(() => {
    const map = {};
    active.forEach((s, i) => { map[s.key] = seriesColor(i); });
    return map;
  }, [active]);

  const toggle = (key) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const hasData = active.length > 0 && chartData.some((row) => active.some((s) => Number(row[s.key]) > 0));

  return (
    <Card
      title="Throughput Over Time"
      padding="none"
      action={<SegmentedControl options={CHART_MODES} value={mode} onChange={setMode} size="sm" />}
    >
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-w-8 px-4 py-2">
          {active.length === 0 ? (
            <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-faint">No series</span>
          ) : active.map((s) => {
            const off = hidden.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => toggle(s.key)}
                aria-pressed={!off}
                className="inline-flex items-center gap-1.5 font-mono text-[11px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
                style={{ opacity: off ? 0.35 : 1 }}
              >
                <span className="size-2" style={{ backgroundColor: colorByKey[s.key] }} />
                {s.name}
              </button>
            );
          })}
        </div>
        <div className="p-4">
          {!hasData ? (
            <EmptyState icon="bar_chart" title="No data" description="No usage recorded for this period." />
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID_STROKE} vertical={false} />
                <XAxis
                  dataKey="t"
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                  tickFormatter={(v) => fmtAxisTime(v, bucketMs)}
                />
                <YAxis
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                  tickFormatter={(v) => fmtMetric(metric, v)}
                />
                <Tooltip
                  content={<ChartTooltip metric={metric} bucketMs={bucketMs} />}
                  cursor={{ stroke: GRID_STROKE }}
                />
                {visible.map((s) => (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.name}
                    stackId="stack"
                    stroke={colorByKey[s.key]}
                    strokeWidth={1.5}
                    fill={colorByKey[s.key]}
                    fillOpacity={0.14}
                    dot={false}
                    activeDot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </Card>
  );
}
