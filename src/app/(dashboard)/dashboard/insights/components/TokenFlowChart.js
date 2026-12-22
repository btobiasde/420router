"use client";

import { useMemo } from "react";
import PropTypes from "prop-types";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import Card from "@/shared/components/Card";
import { fmtTokens, shortDay } from "../format";
import { TOOLTIP_STYLE, AXIS_TICK, GRID_STROKE } from "./chartStyle";

const FLOWS = [
  { key: "cacheRead", label: "Cache read", color: "var(--color-series-1, #34e3a0)" },
  { key: "cacheWrite", label: "Cache write", color: "var(--color-series-2, oklch(74.6% 0.153 232.66))" },
  { key: "uncached", label: "Uncached input", color: "var(--color-series-3, oklch(74.6% 0.131 275))" },
  { key: "output", label: "Output", color: "var(--color-series-4, oklch(87.9% 0.169 91.605))" },
];

export default function TokenFlowChart({ series, bucket }) {
  const rows = useMemo(
    () => series.map((s) => ({ label: shortDay(s.key, bucket), ...s.tokens })),
    [series, bucket],
  );

  return (
    <Card title="Token Flow" padding="none">
      <div className="p-4">
      <ResponsiveContainer width="100%" height={240}>
        <AreaChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={fmtTokens} width={48} />
          <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v, name) => [fmtTokens(v), name]} />
          <Legend wrapperStyle={{ fontSize: 11, fontFamily: "var(--font-mono)" }} iconType="square" iconSize={8} />
          {FLOWS.map((f) => (
            <Area key={f.key} type="monotone" dataKey={f.key} name={f.label} stackId="t" stroke={f.color} fill={f.color} fillOpacity={0.12} strokeWidth={1.5} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
      </div>
    </Card>
  );
}

TokenFlowChart.propTypes = {
  series: PropTypes.array.isRequired,
  bucket: PropTypes.string,
};
