"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_TICK, TOOLTIP_STYLE } from "@/app/(dashboard)/dashboard/insights/components/chartStyle";
import { fmtCompact, fmtInt } from "./format";

export default function TokensChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
        <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={fmtCompact} width={48} />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          cursor={{ fill: "var(--color-surface-2)" }}
          formatter={(value) => [fmtInt(value), "Tokens"]}
        />
        <Bar dataKey="tokens" fill="var(--color-highlight)" radius={0} />
      </BarChart>
    </ResponsiveContainer>
  );
}
