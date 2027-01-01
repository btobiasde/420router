"use client";

import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Modal, SegmentedControl, Skeleton } from "@/shared/components/ui";
import { AXIS_TICK, GRID_STROKE, TOOLTIP_STYLE } from "@/app/(dashboard)/dashboard/insights/components/chartStyle";
import { formatCompact, formatInt } from "@/shared/utils/format";

const RANGES = [{ value: "1h", label: "1 hour" }, { value: "24h", label: "24 hours" }, { value: "7d", label: "7 days" }];
const MEASURES = [{ value: "tps", label: "Tokens per second" }, { value: "ttft", label: "First token" }];
const GROUPS = [{ value: "model", label: "Models" }, { value: "account", label: "Accounts" }];
const COLORS = ["var(--color-series-1, #34e3a0)", "var(--color-series-2, oklch(74.6% 0.153 232.66))", "var(--color-series-4, oklch(87.9% 0.169 91.605))", "var(--color-series-5, oklch(71.8% 0.202 349.761))"];
const RANGE_TEXT = { "1h": "the last hour", "24h": "the last 24 hours", "7d": "the last 7 days" };

const seconds = (value) => (value < 10 ? `${value.toFixed(1)} s` : `${Math.round(value)} s`);
const FORMAT = { tps: (value) => `${Math.round(value)} tok/s`, ttft: seconds };

function timeLabel(iso, range) {
  const date = new Date(iso);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return range === "7d" ? `${date.toLocaleDateString("en-US", { weekday: "short" })} ${time}` : time;
}

function SpeedTable({ groups, measure, by }) {
  const format = FORMAT[measure];
  const faster = measure === "tps" ? "high" : "low";
  const slower = measure === "tps" ? "low" : "high";
  const cell = (group, key) => (group[measure] ? format(group[measure][key]) : "-");
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-w-10 text-[12px] text-muted">
            <th scope="col" className="py-2 pr-3 font-medium">{by === "account" ? "Account" : "Model"}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Typical</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Fastest 10%</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Slowest 10%</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Requests</th>
            <th scope="col" className="py-2 pl-3 text-right font-medium">Chat size</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {groups.map((group, index) => (
            <tr key={group.id} className="border-b border-w-5 last:border-b-0">
              <th scope="row" className="max-w-[220px] py-2 pr-3 font-medium text-foreground">
                <span className="flex items-center gap-2">
                  <span className="size-2 shrink-0" style={{ background: COLORS[index] || "var(--color-w-24)" }} aria-hidden="true" />
                  <span className="break-all">{group.name}</span>
                </span>
              </th>
              <td className="px-3 py-2 text-right font-medium text-foreground">{cell(group, "median")}</td>
              <td className="px-3 py-2 text-right text-w-90">{cell(group, faster)}</td>
              <td className="px-3 py-2 text-right text-w-90">{cell(group, slower)}</td>
              <td className="px-3 py-2 text-right text-w-90">{formatInt(group.requests)}</td>
              <td className="py-2 pl-3 text-right text-w-90">{group.context ? formatCompact(group.context) : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SpeedModal({ provider, label, accounts, onClose }) {
  const [range, setRange] = useState("24h");
  const [measure, setMeasure] = useState("tps");
  const [by, setBy] = useState("model");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: "loading", data: null });

  useEffect(() => {
    const abort = new AbortController();
    setState((current) => ({ status: "loading", data: current.data }));
    fetch(`/api/limits/speed?${new URLSearchParams({ provider, range, by })}`, { signal: abort.signal })
      .then((response) => response.json())
      .then((body) => setState(body.success ? { status: "ready", data: body.data } : { status: "error", data: null }))
      .catch((error) => { if (error.name !== "AbortError") setState({ status: "error", data: null }); });
    return () => abort.abort();
  }, [provider, range, by, attempt]);

  const { status, data } = state;
  const lines = (data?.groups || []).slice(0, COLORS.length);
  const points = useMemo(
    () => (data?.points || []).map((point) => ({ label: timeLabel(point.t, range), ...Object.fromEntries(Object.entries(point[measure]).map(([id, value]) => [`v:${id}`, value])) })),
    [data, measure, range],
  );
  const format = FORMAT[measure];
  const hasRows = data?.groups.length > 0;

  return (
    <Modal isOpen onClose={onClose} title={`Speed of ${label}`} size="xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl options={RANGES} value={range} onChange={setRange} size="sm" />
          <SegmentedControl options={MEASURES} value={measure} onChange={setMeasure} size="sm" />
          {accounts > 1 && <SegmentedControl options={GROUPS} value={by} onChange={setBy} size="sm" />}
        </div>
        {status === "error" ? (
          <div className="flex items-center justify-between gap-3 border border-w-10 px-3 py-3 text-[13px] text-muted">
            <span>Could not load the speed.</span>
            <Button size="xs" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </div>
        ) : !data ? (
          <div className="flex flex-col gap-3" role="status" aria-label="Loading"><Skeleton className="h-56 w-full" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-2/3" /></div>
        ) : !hasRows ? (
          <div className="flex flex-col items-center gap-3 border border-w-10 px-4 py-10 text-center">
            <p className="text-[13px] text-muted">No finished answers in {RANGE_TEXT[range]}.</p>
            {range !== "7d" && <Button size="sm" variant="secondary" onClick={() => setRange(range === "1h" ? "24h" : "7d")}>Show {range === "1h" ? "24 hours" : "7 days"}</Button>}
          </div>
        ) : (
          <div className={`flex flex-col gap-4 transition-opacity duration-150 ${status === "loading" ? "opacity-50" : ""}`}>
            <div className="h-56 w-full" role="img" aria-label={`${measure === "tps" ? "Tokens per second" : "Seconds to the first token"} over ${RANGE_TEXT[range]}. The table below has the numbers.`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={GRID_STROKE} vertical={false} />
                  <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={28} />
                  <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} tickFormatter={(value) => (measure === "tps" ? formatCompact(value) : `${value} s`)} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ stroke: "var(--color-w-24)" }} formatter={(value, name) => [format(value), name]} />
                  {lines.map((group, index) => (
                    <Line key={group.id} dataKey={`v:${group.id}`} name={group.name} stroke={COLORS[index]} strokeWidth={2} dot={{ r: 2, strokeWidth: 0, fill: COLORS[index] }} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <SpeedTable groups={data.groups} measure={measure} by={by} />
            <p className="text-[12px] text-muted">
              {measure === "tps" ? "Measured from the first to the last token of real answers." : "Time until the first token. Large chats take longer, so compare the chat size."}
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
