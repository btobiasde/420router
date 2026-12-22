"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import {
  Badge,
  Card,
  Crosshairs,
  Drawer,
  EmptyState,
  Pagination,
  SegmentedControl,
  Select,
  Skeleton,
  StatTile,
  Button,
} from "@/shared/components/ui";
import { formatAgo, formatCompact, formatDateTime, formatInt, formatMs, formatPercent } from "@/shared/utils/format";
import { AXIS_TICK, GRID_STROKE, TOOLTIP_STYLE } from "./chartTheme";

const PERIODS = [
  { value: "24h", label: "24H" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
];
const PAGE_SIZES = [25, 50, 100];
const NO_PERIOD = { "24h": 24 * 60 * 60 * 1000, "7d": 7 * 24 * 60 * 60 * 1000, "30d": 30 * 24 * 60 * 60 * 1000 };

function periodStart(period, nowMs) {
  return nowMs - (NO_PERIOD[period] || NO_PERIOD["24h"]);
}

function statusTone(status) {
  if (status >= 500) return "danger";
  if (status === 429) return "warning";
  return "neutral";
}

function ErrorRow({ row, onOpen }) {
  return (
    <tr className="group cursor-pointer hover:bg-w-2" onClick={() => onOpen(row)}>
      <td className="whitespace-nowrap font-mono text-[12px] text-w-70" title={row.timestamp}>{formatAgo(row.timestamp)}</td>
      <td className="min-w-0 max-w-[220px]">
        <div className="truncate text-[13px] text-w-90" title={row.providerName || row.provider}>{row.providerName || row.provider}</div>
        {row.accountName ? <div className="truncate text-[11px] text-muted" title={row.accountName}>{row.accountName}</div> : null}
      </td>
      <td className="max-w-[220px]">
        <div className="truncate font-mono text-[12px] text-w-90" title={row.model}>{row.model || "-"}</div>
        {row.requestedModel && row.requestedModel !== row.model ? (
          <div className="truncate font-mono text-[11px] text-muted" title={row.requestedModel}>requested {row.requestedModel}</div>
        ) : null}
      </td>
      <td>
        <Badge variant={statusTone(row.status)} size="sm" title={String(row.status)}>
          {row.label || String(row.status)}
        </Badge>
      </td>
      <td className="max-w-[260px]">
        <div className="truncate text-[12px] text-muted" title={row.message || ""}>{row.message || "-"}</div>
      </td>
      <td className="max-w-[160px] truncate font-mono text-[12px] text-w-70" title={row.keyName || ""}>{row.keyName || "-"}</td>
      <td className="max-w-[140px] truncate text-[12px] text-w-70" title={row.clientTool || ""}>{row.clientTool || "-"}</td>
      <td className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums text-w-70">
        {row.durationMs === null || row.durationMs === undefined ? "-" : formatMs(row.durationMs)}
      </td>
    </tr>
  );
}

ErrorRow.propTypes = {
  row: PropTypes.object.isRequired,
  onOpen: PropTypes.func.isRequired,
};

function DetailField({ label, children }) {
  return (
    <div className="min-w-0">
      <div className="ui-kicker">{label}</div>
      <div className="break-words text-[13px] text-w-90">{children}</div>
    </div>
  );
}

DetailField.propTypes = { label: PropTypes.string.isRequired, children: PropTypes.node };

export default function ErrorsTab() {
  const [period, setPeriod] = useState("24h");
  const [provider, setProvider] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [nowMs] = useState(() => Date.now());
  const seq = useRef(0);

  const query = useMemo(() => {
    const params = new URLSearchParams({ period, page: String(page), pageSize: String(pageSize) });
    if (provider) params.set("provider", provider);
    if (status) params.set("status", status);
    return params.toString();
  }, [period, provider, status, page, pageSize]);

  const load = useCallback(async () => {
    const id = ++seq.current;
    try {
      const res = await fetch(`/api/usage/errors?${query}`, { headers: { Accept: "application/json" } });
      const json = await res.json().catch(() => null);
      if (id !== seq.current) return;
      if (!res.ok || !json?.success) throw new Error(json?.message || "Could not load failed attempts.");
      setData(json.data);
      setError("");
    } catch (err) {
      if (id !== seq.current) return;
      setError("Could not load failed attempts.");
    } finally {
      if (id === seq.current) {
        setLoading(false);
        setFetching(false);
      }
    }
  }, [query]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const changePeriod = (value) => {
    setFetching(true);
    setPeriod(value);
    setPage(1);
  };
  const changeProvider = (value) => {
    setFetching(true);
    setProvider(value);
    setPage(1);
  };
  const changeStatus = (value) => {
    setFetching(true);
    setStatus(value);
    setPage(1);
  };
  const changePageSize = (value) => {
    setFetching(true);
    setPageSize(value);
    setPage(1);
  };
  const changePage = (value) => {
    setFetching(true);
    setPage(value);
  };
  const retry = () => {
    setFetching(true);
    void load();
  };

  const summary = data?.summary || {};
  const items = data?.items || [];
  const pagination = data?.pagination || { page, pageSize, totalItems: 0, totalPages: 1 };
  const series = useMemo(() => data?.series || [], [data]);
  const byStatus = useMemo(() => data?.summary?.byStatus || [], [data]);
  const byProvider = useMemo(() => data?.summary?.byProvider || [], [data]);

  const topStatus = byStatus[0] || null;
  const topProvider = byProvider[0] || null;

  const providerOptions = useMemo(
    () => [{ value: "", label: "All providers" }, ...byProvider.map((p) => ({ value: p.provider, label: p.name || p.provider }))],
    [byProvider]
  );
  const statusOptions = useMemo(
    () => [{ value: "", label: "All statuses" }, ...byStatus.map((s) => ({ value: String(s.status), label: `${s.label || s.status} (${formatInt(s.count)})` }))],
    [byStatus]
  );

  const periodLabel = PERIODS.find((p) => p.value === period)?.label || period;
  const recordingSince = data?.recordingSince || null;
  const sinceMs = recordingSince ? Date.parse(recordingSince) : NaN;
  const recordingPartial = Number.isFinite(sinceMs) && sinceMs > periodStart(period, nowMs) + 60 * 1000;

  const clearFilters = () => {
    setProvider("");
    setStatus("");
    setPage(1);
  };
  const hasFilters = Boolean(provider || status);

  const chartData = useMemo(
    () => series.map((point) => ({ t: point.t, count: point.count || 0 })),
    [series]
  );
  const hasChart = chartData.some((p) => p.count > 0);

  const tiles = (
    <div className="relative grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
      <Crosshairs />
      <StatTile label="Failed attempts" value={formatCompact(summary.failed || 0)} subtitle="One row is one failed attempt" active className="min-w-0">
        <span className="sr-only">{formatInt(summary.failed || 0)} failed attempts</span>
      </StatTile>
      <StatTile label="Error rate" value={formatPercent(summary.errorRate || 0)} subtitle={`${formatInt(summary.failed || 0)} failed - ${formatInt(summary.succeeded || 0)} answered`} className="min-w-0" />
      <StatTile
        label="Most frequent status"
        value={topStatus ? topStatus.label || String(topStatus.status) : "-"}
        subtitle={topStatus ? `${formatInt(topStatus.count)} attempts` : "No failures yet"}
        className="min-w-0"
      />
      <StatTile
        label="Most affected provider"
        value={topProvider ? topProvider.name || topProvider.provider : "-"}
        subtitle={topProvider ? `${formatInt(topProvider.count)} failed - ${formatPercent(topProvider.errorRate || 0)} error rate` : "No failures yet"}
        className="min-w-0"
      />
    </div>
  );

  const table = (
    <Card
      title={`Failed attempts - ${periodLabel}`}
      padding="none"
      action={<span className="font-mono text-[11px] text-muted">{formatInt(pagination.totalItems || 0)} total</span>}
    >
      {loading && !data ? (
        <div className="flex flex-col gap-px bg-w-10">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="flex h-10 items-center gap-4 bg-surface px-4">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="ml-auto h-3 w-20" />
            </div>
          ))}
        </div>
      ) : !items.length ? (
        <div className="p-4">
          <EmptyState icon="error" title="No failed attempts in this period" description="Nothing failed in this window. Try a longer period or clear the filters." />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="ui-table min-w-[980px]">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Provider</th>
                  <th>Model</th>
                  <th>Status</th>
                  <th>Message</th>
                  <th>Key</th>
                  <th>Client</th>
                  <th className="text-right">Duration</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <ErrorRow key={row.id} row={row} onOpen={setSelected} />
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={pagination.page}
            pageSize={pageSize}
            totalItems={pagination.totalItems}
            onPageChange={changePage}
            onPageSizeChange={changePageSize}
            className="border-t border-w-5 px-4"
          />
        </>
      )}
    </Card>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SegmentedControl options={PERIODS} value={period} onChange={changePeriod} size="sm" />
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter by provider"
            value={provider}
            onChange={(e) => changeProvider(e.target.value)}
            options={providerOptions}
            placeholder="All providers"
            className="w-full sm:w-48"
          />
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => changeStatus(e.target.value)}
            options={statusOptions}
            placeholder="All statuses"
            className="w-full sm:w-48"
          />
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="h-8 border border-w-10 px-2.5 text-[13px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-w-5"
            >
              Clear
            </button>
          ) : null}
        </div>
        {fetching ? <Skeleton className="h-3 w-16" /> : null}
      </div>

      <p className="text-[12px] text-muted">
        One row is one failed upstream attempt. A combo or account fallback may still have answered the request.
      </p>
      {recordingPartial ? (
        <p className="text-[12px] text-warning">
          Failures are recorded since {formatDateTime(recordingSince)}. Counts before that date are not included.
        </p>
      ) : null}

      {error ? (
        <Card className="flex items-center justify-between gap-3 p-3 text-[13px] text-danger" role="alert">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={retry}>Retry</Button>
        </Card>
      ) : null}

      {loading && !data ? (
        <>
          <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-7 w-24" />
                <Skeleton className="h-3 w-32" />
              </div>
            ))}
          </div>
          <Skeleton className="h-52 w-full" />
        </>
      ) : data ? (
        <>
          {tiles}
          <Card title="Failed attempts over time" padding="none" action={<span className="font-mono text-[11px] text-muted">{periodLabel}</span>}>
            <div className="p-4">
              {!hasChart ? (
                <EmptyState icon="bar_chart" title="No failed attempts in this period" description="Nothing failed in this window." />
              ) : (
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid stroke={GRID_STROKE} vertical={false} />
                    <XAxis
                      dataKey="t"
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={24}
                      tickFormatter={(t) => {
                        const d = new Date(t);
                        return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
                      }}
                    />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} width={40} tickFormatter={(v) => formatCompact(v)} />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: GRID_STROKE }}
                      labelFormatter={(t) => formatDateTime(t)}
                      formatter={(value) => [formatInt(value), "Failed attempts"]}
                    />
                    <Bar dataKey="count" fill="var(--color-danger)" maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>
          {table}
        </>
      ) : null}

      <Drawer isOpen={Boolean(selected)} onClose={() => setSelected(null)} title="Failed attempt" width="lg">
        {selected ? (
          <div className="flex flex-col gap-4">
            <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 border border-w-10 bg-well p-4 sm:grid-cols-2">
              <DetailField label="Time">{formatDateTime(selected.timestamp)}</DetailField>
              <DetailField label="Status">
                <Badge variant={statusTone(selected.status)} size="sm" dot>
                  {selected.label || String(selected.status)}
                </Badge>
              </DetailField>
              <DetailField label="Provider">{selected.providerName || selected.provider || "-"}</DetailField>
              <DetailField label="Account">{selected.accountName || "-"}</DetailField>
              <DetailField label="Model">{selected.model || "-"}</DetailField>
              <DetailField label="Requested model">{selected.requestedModel || "-"}</DetailField>
              <DetailField label="Key">{selected.keyName || "-"}</DetailField>
              <DetailField label="Client">{selected.clientTool || "-"}</DetailField>
              <DetailField label="Duration">
                {selected.durationMs === null || selected.durationMs === undefined ? "-" : formatMs(selected.durationMs)}
              </DetailField>
              <DetailField label="ID">
                <span className="break-all font-mono text-[12px] text-w-70">{selected.id}</span>
              </DetailField>
            </div>
            <div>
              <div className="ui-kicker mb-1">Message</div>
              <pre className="max-h-[240px] max-w-full overflow-auto whitespace-pre-wrap break-words border border-w-10 bg-well p-3 font-mono text-[12px] text-w-90">{selected.message || "-"}</pre>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
