"use client";

import { useMemo, useState } from "react";
import PropTypes from "prop-types";
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import SegmentedControl from "@/shared/components/SegmentedControl";
import { fmtUsd, shortDay, SAVING_SOURCES } from "../format";
import { TOOLTIP_STYLE, AXIS_TICK, GRID_STROKE } from "./chartStyle";

const MODES = [
  { value: "saved", label: "Savings by source" },
  { value: "cost", label: "Actual vs. without savers" },
];

export default function SavingsChart({ series, bucket }) {
  const [mode, setMode] = useState("saved");

  const rows = useMemo(
    () => series.map((s) => ({
      label: shortDay(s.key, bucket),
      cache: s.saved.cache,
      rewrite: s.saved.rewrite,
      rtk: s.saved.rtk,
      headroom: s.saved.headroom,
      actual: s.cost.actual,
      withoutSavers: s.cost.withoutSavers,
    })),
    [series, bucket],
  );

  const activeSources = SAVING_SOURCES.filter((src) => rows.some((r) => Math.abs(r[src.key]) > 0));

  return (
    <Card title="Savings Over Time" padding="none" action={<SegmentedControl options={MODES} value={mode} onChange={setMode} size="sm" />}>
      {!rows.length ? (
        <div className="p-4">
          <EmptyState icon="bar_chart" title="No data" description="No data for this period." />
        </div>
      ) : (
        <div className="p-4">
        <ResponsiveContainer width="100%" height={260}>
          <ComposedChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={fmtUsd} width={56} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v, name) => [fmtUsd(v), name]} cursor={{ fillOpacity: 0.05 }} />
            <Legend wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} iconType="square" iconSize={8} />
            {mode === "saved"
              ? activeSources.map((src) => (
                  <Bar key={src.key} dataKey={src.key} name={src.label} stackId="s" fill={src.color} fillOpacity={0.85} maxBarSize={36} />
                ))
              : [
                  <Bar key="actual" dataKey="actual" name="Actual" fill="var(--color-series-1, #34e3a0)" maxBarSize={36} />,
                  <Line key="w" type="monotone" dataKey="withoutSavers" name="Without savers" stroke="var(--color-muted)" strokeDasharray="4 3" dot={false} strokeWidth={1.5} />,
                ]}
          </ComposedChart>
        </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

SavingsChart.propTypes = {
  series: PropTypes.array.isRequired,
  bucket: PropTypes.string,
};
