"use client";

import { useState, useEffect, useCallback } from "react";
import PropTypes from "prop-types";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import SegmentedControl from "@/shared/components/SegmentedControl";
import { Skeleton } from "@/shared/components/Loading";
import { AXIS_TICK, GRID_STROKE, SERIES_COLORS, TOOLTIP_STYLE } from "./chartTheme";

const fmtTokens = (n) => {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n || 0);
};

const fmtCost = (n) => `$${(n || 0).toFixed(4)}`;
const fmtRequests = (n) => String(n || 0);

const VIEW_MODES = [
  { value: "tokens", label: "Tokens" },
  { value: "requests", label: "Requests" },
  { value: "cost", label: "Cost" },
];

const VIEW_CONFIG = {
  tokens:   { dataKey: "tokens",   color: SERIES_COLORS[0], formatter: fmtTokens,   label: "Tokens" },
  requests: { dataKey: "requests", color: SERIES_COLORS[1], formatter: fmtRequests, label: "Requests" },
  cost:     { dataKey: "cost",     color: SERIES_COLORS[3], formatter: fmtCost,     label: "Cost" },
};

export default function UsageChart({ period = "7d" }) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [viewMode, setViewMode] = useState("tokens");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/usage/chart?period=${period}`);
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const json = await res.json();
      setData(Array.isArray(json) ? json : []);
    } catch (e) {
      console.error("Failed to fetch chart data:", e);
      setError("Could not load usage chart.");
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const cfg = VIEW_CONFIG[viewMode];
  const hasData = data.some((d) => (d[cfg.dataKey] || 0) > 0);

  return (
    <Card
      title="Usage Over Time"
      padding="none"
      action={<SegmentedControl options={VIEW_MODES} value={viewMode} onChange={setViewMode} size="sm" />}
    >
      <div className="p-4">
        {loading ? (
          <div className="flex h-56 flex-col justify-end gap-2 px-2">
            <div className="flex h-40 items-end gap-1.5">
              {[38, 62, 45, 80, 54, 70, 34, 58, 76, 48, 66, 40].map((height, index) => (
                <Skeleton key={index} className="flex-1" style={{ height: `${height}%` }} />
              ))}
            </div>
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
            </div>
          </div>
        ) : error ? (
          <EmptyState icon="error" title="Load failed" description={error} actionLabel="Retry" onAction={fetchData} />
        ) : !hasData ? (
          <EmptyState icon="bar_chart" title="No data" description="No usage recorded for this period." />
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="0" stroke={GRID_STROKE} vertical={false} />
              <XAxis
                dataKey="label"
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                tickFormatter={cfg.formatter}
                width={52}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                cursor={{ stroke: GRID_STROKE }}
                formatter={(value) => [cfg.formatter(value), cfg.label]}
              />
              <Area
                type="monotone"
                dataKey={cfg.dataKey}
                stroke={cfg.color}
                strokeWidth={2}
                fill={cfg.color}
                fillOpacity={0.08}
                dot={false}
                activeDot={{ r: 3 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </Card>
  );
}

UsageChart.propTypes = {
  period: PropTypes.string,
};
