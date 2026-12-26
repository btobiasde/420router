"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PropTypes from "prop-types";
import { Button, Card, Crosshairs, EmptyState, Select, Skeleton, StatTile } from "@/shared/components/ui";
import useDashboardRole from "@/shared/hooks/useDashboardRole";
import { formatCompact, formatInt, formatMs, formatPercent } from "@/shared/utils/format";
import { formatBytes } from "../../token-saver/components/hybridClsModel";
import HybridClsStatsTable from "./HybridClsStatsTable";

const ALL = "";
const LOAD_ERROR = "Could not load Hybrid CLS insights.";
const SETUP_HREF = "/dashboard/token-saver?tab=hybrid-cls";

const API_PERIODS = { today: "24h", "24h": "24h", "7d": "7d", "30d": "30d", "60d": "60d", all: "60d" };

const PERIOD_NOTES = {
  today: "Today shows the last 24 hours here.",
  all: "Hybrid CLS insights cover at most the last 60 days.",
};

const REASON_LABELS = {
  long: "Long context",
  short: "Short context",
  reuse: "Reuse rule",
  warm: "Warm session",
  forced: "Forced by mode",
  disabled: "Disabled",
  no_context: "No context",
  spill: "Spill",
  error: "Error",
  unavailable: "Service unavailable",
};

const MODEL_COLUMN = { key: "model", label: "Model" };

const HOUR_COLUMN = {
  key: "bucket",
  label: "Hour",
  format: (value) => new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }),
};

const DAY_COLUMN = {
  key: "bucket",
  label: "Day (UTC)",
  format: (value) => new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }),
};

const measuredSubtitle = (value, text) => (value === null || value === undefined ? "Not measured" : text);

function Kpis({ totals }) {
  const hitShare = totals.requests > 0 && totals.hits !== null ? totals.hits / totals.requests : null;
  return (
    <div className="relative grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 xl:grid-cols-3">
      <Crosshairs />
      <StatTile label="Requests" value={formatInt(totals.requests)} subtitle={`${formatInt(totals.cls)} CLS-v2, ${formatInt(totals.standard)} standard KV`} active />
      <StatTile label="Session hits" value={formatInt(totals.hits)} subtitle={measuredSubtitle(hitShare, `${formatPercent(hitShare)} of all requests`)} />
      <StatTile label="Errors" value={formatInt(totals.errors)} subtitle="Failures or missing metrics" />
      <StatTile label="Avg prefill" value={formatMs(totals.avgPrefillMs)} subtitle={measuredSubtitle(totals.avgPrefillMs, "Time to load context")} />
      <StatTile label="Avg CLS query" value={formatMs(totals.avgQueryMs)} subtitle={measuredSubtitle(totals.avgQueryMs, "First forward pass after prefill")} />
      <StatTile label="Context tokens" value={formatCompact(totals.contextTokens)} subtitle={measuredSubtitle(totals.queryTokens, `${formatCompact(totals.queryTokens)} query tokens`)} />
    </div>
  );
}

Kpis.propTypes = { totals: PropTypes.object.isRequired };

function ListRow({ label, value, note }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 border-b border-w-5 py-2 last:border-b-0">
      <dt className="min-w-0 truncate text-[13px] text-w-70">{label}</dt>
      <dd className="flex shrink-0 items-baseline gap-2 font-mono text-[13px] tabular-nums text-w-90">
        {value}
        {note && <span className="w-14 text-right text-[11px] text-muted">{note}</span>}
      </dd>
    </div>
  );
}

ListRow.propTypes = { label: PropTypes.string.isRequired, value: PropTypes.string.isRequired, note: PropTypes.string };

function Details({ totals, reasons }) {
  const sorted = [...reasons].sort((a, b) => b.count - a.count);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-6 xl:grid-cols-2">
      <Card title="Routing reasons" className="min-w-0">
        {sorted.length ? (
          <dl>
            {sorted.map((item) => (
              <ListRow
                key={item.reason}
                label={REASON_LABELS[item.reason] || item.reason}
                value={formatInt(item.count)}
                note={totals.requests > 0 ? formatPercent(item.count / totals.requests) : undefined}
              />
            ))}
          </dl>
        ) : (
          <p className="text-[13px] text-muted">No routing reasons were recorded for these requests.</p>
        )}
        <h3 className="ui-kicker mt-5">Prefill and updates</h3>
        <dl>
          <ListRow label="Training steps" value={formatInt(totals.tttStepsRun)} />
          <ListRow label="Retained spans" value={formatInt(totals.retainedSpans)} />
          <ListRow label="Evicted candidates" value={formatInt(totals.evictedCandidates)} />
        </dl>
      </Card>
      <Card title="Memory and sessions" className="min-w-0">
        <dl>
          <ListRow label="Peak register memory" value={formatBytes(totals.peakRegisterBytes)} />
          <ListRow label="Peak unpacked adapters" value={formatBytes(totals.peakAdapterBytes)} />
          <ListRow label="Peak KV memory" value={formatBytes(totals.peakKvBytes)} />
          <ListRow label="Peak cached sessions" value={formatInt(totals.peakSessions)} />
          <ListRow label="Avg hippocampus tokens" value={formatInt(totals.avgHippocampusTokens)} />
          <ListRow label="Diff updates" value={formatInt(totals.diffs)} />
          <ListRow label="Spills" value={formatInt(totals.spills)} />
        </dl>
        <p className="mt-2 text-[11px] text-muted">Memory peaks are per request at prefill, not total GPU use. A dash means no measurement.</p>
      </Card>
    </div>
  );
}

Details.propTypes = { totals: PropTypes.object.isRequired, reasons: PropTypes.array.isRequired };

export default function HybridClsTab({ period }) {
  const role = useDashboardRole();
  const [connection, setConnection] = useState(null);
  const [model, setModel] = useState(ALL);
  const [options, setOptions] = useState({ connections: [], models: [] });
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState({ key: "", data: null, error: "" });

  const apiPeriod = API_PERIODS[period] || "7d";
  const params = new URLSearchParams({ period: apiPeriod });
  if (connection) params.set("connectionId", connection.id);
  if (model !== ALL) params.set("model", model);
  const query = params.toString();
  const key = `${query}#${reload}`;
  const loading = result.key !== key;

  useEffect(() => {
    const controller = new AbortController();
    const run = async () => {
      try {
        const response = await fetch(`/api/hybrid-cls/insights?${query}`, { cache: "no-store", signal: controller.signal });
        const json = await response.json().catch(() => null);
        if (!response.ok || !json?.success) throw new Error(json?.message || LOAD_ERROR);
        setOptions({ connections: json.data.connections || [], models: json.data.models || [] });
        setResult({ key, data: json.data, error: "", hourly: apiPeriod === "24h" });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult({ key, data: null, error: error instanceof TypeError ? LOAD_ERROR : error.message });
      }
    };
    run();
    return () => controller.abort();
  }, [key, query, apiPeriod]);

  const connections = connection && !options.connections.some((c) => c.id === connection.id)
    ? [...options.connections, connection]
    : options.connections;
  const models = model !== ALL && !options.models.includes(model) ? [...options.models, model] : options.models;
  const filtered = Boolean(connection) || model !== ALL;
  const { data } = result;
  const error = loading ? "" : result.error;
  const note = PERIOD_NOTES[period];
  const isAdmin = role === "admin";

  const clearFilters = () => {
    setConnection(null);
    setModel(ALL);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
      <div className="flex flex-col gap-1">
        <p className="text-[13px] text-w-70">
          Measured inference memory use of your Hybrid CLS service. These are not prompt token savings and carry no dollar value.
          {isAdmin && (
            <>
              {" "}
              <Link href={SETUP_HREF} className="text-foreground underline hover:opacity-80">Configure Hybrid CLS</Link>
            </>
          )}
        </p>
        {note && <p className="text-[11px] text-muted">{note}</p>}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {connections.length > 0 && (
          <Select
            aria-label="Filter by connection"
            options={[{ value: ALL, label: "All connections" }, ...connections.map((c) => ({ value: c.id, label: c.name }))]}
            value={connection?.id || ALL}
            onChange={(e) => setConnection(connections.find((c) => c.id === e.target.value) || null)}
            className="w-full sm:w-60"
          />
        )}
        {models.length > 0 && (
          <Select
            aria-label="Filter by model"
            options={[{ value: ALL, label: "All models" }, ...models.map((m) => ({ value: m, label: m }))]}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full sm:w-60"
          />
        )}
        <div className="flex gap-2">
          {filtered && <Button size="md" variant="outline" onClick={clearFilters}>Clear filters</Button>}
          <Button size="md" variant="secondary" icon="refresh" loading={loading} onClick={() => setReload((n) => n + 1)}>
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 border border-danger/30 bg-danger-soft p-3 text-[13px] text-danger" role="alert">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={() => setReload((n) => n + 1)}>Retry</Button>
        </div>
      )}

      {!data ? (
        loading && (
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6" role="status" aria-busy="true" aria-label="Loading Hybrid CLS insights">
            <div className="grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-7 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
              ))}
            </div>
            <Skeleton className="h-[240px] w-full" />
          </div>
        )
      ) : (
        <div className={`flex min-w-0 flex-col gap-4 transition-opacity sm:gap-6 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {data.totals.requests > 0 ? (
            <>
              <Kpis totals={data.totals} />
              <Details totals={data.totals} reasons={data.byReason || []} />
              {data.series?.length > 0 && (
                <HybridClsStatsTable
                  key={result.hourly ? "hours" : "days"}
                  title="Over time"
                  rows={data.series}
                  firstColumn={result.hourly ? HOUR_COLUMN : DAY_COLUMN}
                  initialSort="bucket"
                />
              )}
              {data.byModel?.length > 0 && (
                <HybridClsStatsTable title="By model" rows={data.byModel} firstColumn={MODEL_COLUMN} initialSort="requests" />
              )}
            </>
          ) : (
            <EmptyState
              icon="memory"
              title="No Hybrid CLS requests recorded"
              description={filtered
                ? "Nothing matches these filters. Clear them or try a longer period."
                : "Metrics appear once requests run through an enabled connection. Try a longer period."}
              action={isAdmin && !filtered ? <Button size="sm" href={SETUP_HREF}>Set up Hybrid CLS</Button> : null}
            />
          )}
        </div>
      )}
    </div>
  );
}

HybridClsTab.propTypes = { period: PropTypes.string.isRequired };
