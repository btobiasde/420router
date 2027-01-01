"use client";

import PropTypes from "prop-types";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const AXIS_TICK = {
  fontFamily: "var(--font-mono)",
  fontSize: 11,
  fill: "var(--color-muted)",
};

const TOOLTIP_STYLE = {
  backgroundColor: "var(--color-surface-2)",
  border: "1px solid var(--color-border)",
  borderRadius: 0,
  fontSize: 12,
  fontFamily: "var(--font-mono)",
};

export default function OverviewPlot({ rows, config }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="0" stroke="var(--color-w-5)" vertical={false} />
        <XAxis
          dataKey="label"
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          interval={3}
          minTickGap={16}
        />
        <YAxis
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          tickFormatter={config.axis}
          width={56}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          cursor={{ stroke: "var(--color-w-10)" }}
          labelFormatter={(label) => label}
          formatter={(value) => [config.format(value), config.label]}
        />
        <Area
          type="monotone"
          dataKey={config.key}
          name={config.label}
          stroke={config.color}
          strokeWidth={1.5}
          fill={config.color}
          fillOpacity={0.08}
          dot={false}
          activeDot={{ r: 3 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

OverviewPlot.propTypes = {
  rows: PropTypes.array.isRequired,
  config: PropTypes.object.isRequired,
};
