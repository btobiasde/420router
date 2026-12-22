"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import SegmentedControl from "@/shared/components/SegmentedControl";
import Select from "@/shared/components/Select";
import StatTile from "@/shared/components/StatTile";
import Crosshairs from "@/shared/components/Crosshairs";
import Tooltip from "@/shared/components/Tooltip";
import { Skeleton } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { fmtCompact, fmtCost, fmtDelta, fmtInt, fmtPct } from "./format";
import ProviderTable from "./ProviderTable";
import WhoSection from "./WhoSection";
import dynamic from "next/dynamic";

const ProvidersChart = dynamic(() => import("./ProvidersChart"), { ssr: false, loading: () => <Skeleton className="h-[340px] w-full" /> });

const PERIODS = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "90d", label: "90D" },
  { value: "all", label: "All" },
];

const LIVE_TICK_MS = 5000;
const LIVE_PAUSE_ON_HIDDEN = true;
const ERROR_PERIODS = new Set(["24h", "7d", "30d"]);

function ErrorRateValue({ errorRate, errors, available, reason }) {
  if (!available || errorRate === null || errorRate === undefined || !Number.isFinite(errorRate)) {
    return (
      <Tooltip text={reason}>
        <span tabIndex={0} className="font-mono text-[26px] font-normal leading-8 tracking-[0.02em] text-w-80 tabular-nums">-</span>
      </Tooltip>
    );
  }
  return <span title={`${fmtInt(errors)} failed attempts`}>{fmtPct(errorRate)}</span>;
}

ErrorRateValue.propTypes = {
  errorRate: PropTypes.number,
  errors: PropTypes.number,
  available: PropTypes.bool,
  reason: PropTypes.string,
};

function Delta({ value, invert = false }) {
  const d = fmtDelta(value);
  if (!d) return <span className="font-mono text-[11px] text-faint">no previous</span>;
  const positive = d.dir > 0;
  const good = invert ? !positive : positive;
  const color = d.dir === 0 ? "text-muted" : good ? "text-highlight" : "text-danger";
  return (
    <span className={cn("inline-flex items-center gap-1 font-mono text-[11px] tabular-nums", color)}>
      {d.dir > 0 ? "▲" : d.dir < 0 ? "▼" : ""}
      {d.text}
      <span className="text-faint">vs prev</span>
    </span>
  );
}

function SkeletonBlock() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-3 bg-background px-5 pb-5 pt-[18px]">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </div>
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

export default function ProviderInsightsTab() {
  const [period, setPeriod] = useState("7d");
  const [connectionId, setConnectionId] = useState(null);
  const [provider, setProvider] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [live, setLive] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [refreshTick, setRefreshTick] = useState(0);
  const [failures, setFailures] = useState(null);

  const requestSeq = useRef(0);
  const liveRef = useRef(false);
  const fetchRef = useRef(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set("period", period);
    if (connectionId) params.set("connectionId", connectionId);
    if (provider) params.set("provider", provider);
    if (connectionId || provider) {
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
    }
    return params.toString();
  }, [period, connectionId, provider, page, pageSize]);

  const fetchData = useCallback(async (silent = false) => {
    const seq = ++requestSeq.current;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch(`/api/usage/providers-insights?${query}`, { headers: { Accept: "application/json" } });
      let body = null;
      try { body = await res.json(); } catch { body = null; }
      if (!res.ok || !body || body.success !== true) {
        throw new Error((body && body.message) || `Request failed (${res.status})`);
      }
      if (seq !== requestSeq.current) return;
      setData(body.data);
      setError(null);
      setLastUpdate(Date.now());
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err && err.message ? err.message : "Could not load provider insights.");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [query]);

  fetchRef.current = fetchData;

  useEffect(() => {
    setPage(1);
  }, [period, connectionId, provider]);

  useEffect(() => {
    if (!ERROR_PERIODS.has(period)) return undefined;
    let active = true;
    const params = new URLSearchParams({ period, pageSize: "25" });
    if (provider) params.set("provider", provider);
    if (connectionId) params.set("connectionId", connectionId);
    fetch(`/api/usage/errors?${params}`, { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!active) return;
        if (!body || body.success !== true || !body.data) {
          setFailures({ period, failed: null, errorRate: null, byProvider: new Map() });
          return;
        }
        setFailures({
          period,
          failed: body.data.summary?.failed ?? null,
          errorRate: body.data.summary?.errorRate ?? null,
          byProvider: new Map((body.data.summary?.byProvider || []).map((p) => [p.provider, p])),
        });
      })
      .catch(() => {
        if (active) setFailures({ period, failed: null, errorRate: null, byProvider: new Map() });
      });
    return () => {
      active = false;
    };
  }, [period, provider, connectionId, refreshTick]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshTick]);

  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  useEffect(() => {
    if (!live) return undefined;
    let source = null;
    let retry = null;
    let closed = false;
    let pending = false;
    let lastRun = 0;

    const refresh = () => {
      if (closed || !liveRef.current) return;
      const now = Date.now();
      if (now - lastRun < LIVE_TICK_MS) return;
      lastRun = now;
      if (pending) return;
      pending = true;
      Promise.resolve(fetchRef.current && fetchRef.current(true)).finally(() => { pending = false; });
    };

    const connect = () => {
      if (closed || !liveRef.current || typeof EventSource === "undefined") return;
      if (source) source.close();
      source = new EventSource("/api/usage/stream");
      source.onmessage = refresh;
      source.onerror = () => {
        if (source) source.close();
        source = null;
        if (closed) return;
        retry = setTimeout(connect, 5000);
      };
    };

    connect();
    const fallback = typeof EventSource === "undefined" ? setInterval(refresh, LIVE_TICK_MS) : null;

    return () => {
      closed = true;
      if (source) source.close();
      if (retry) clearTimeout(retry);
      if (fallback) clearInterval(fallback);
    };
  }, [live]);

  useEffect(() => {
    setLive(true);
    if (typeof document === "undefined") return undefined;
    const onVis = () => {
      if (!document.hidden && liveRef.current) {
        if (fetchRef.current) fetchRef.current(true);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const providerOptions = useMemo(() => {
    const opts = [{ value: "", label: "All providers" }];
    for (const p of data?.providers || []) {
      opts.push({ value: p.id, label: p.displayName });
    }
    return opts;
  }, [data?.providers]);

  const accountOptions = useMemo(() => {
    const opts = [{ value: "", label: "All accounts" }];
    const seen = new Set();
    for (const p of data?.providers || []) {
      for (const c of p.connections || []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        opts.push({ value: c.id, label: `${c.name} - ${p.displayName}` });
      }
    }
    return opts;
  }, [data?.providers]);

  const scoped = Boolean(connectionId || provider);
  const totals = data?.totals || null;

  const handleSelectAccount = useCallback((connId) => {
    setConnectionId((prev) => (prev === connId ? null : connId));
  }, []);

  const handleSelectProvider = useCallback((provId) => {
    setProvider((prev) => (prev === provId ? null : provId));
  }, []);

  const clearFilters = useCallback(() => {
    setConnectionId(null);
    setProvider(null);
  }, []);

  const failuresReady = failures && failures.period === period;
  const failedCount = failuresReady && failures.failed !== null ? failures.failed : null;
  const errorRate = failuresReady ? failures.errorRate : null;
  const errorRateReason = !ERROR_PERIODS.has(period)
    ? "Failed attempts are recorded for 24h, 7d and 30d only."
    : failuresReady
      ? "No error rate for this period."
      : "Failed attempts are loading.";

  const stats = totals
    ? [
        {
          label: "Requests",
          value: fmtInt(totals.requests),
          delta: totals.deltas?.requests,
          subtitle: failedCount === null ? "Failed attempts not stored for this period" : `${fmtInt(failedCount)} failed attempts`,
        },
        {
          label: "Tokens",
          value: fmtCompact(totals.tokens),
          delta: totals.deltas?.tokens,
          subtitle: `${fmtCompact(totals.promptTokens)} in / ${fmtCompact(totals.completionTokens)} out`,
        },
        {
          label: "Cost",
          value: fmtCost(totals.cost),
          delta: totals.deltas?.cost,
          subtitle: "Estimated, not billing",
        },
        {
          label: "Error rate",
          value: (
            <ErrorRateValue
              errorRate={errorRate}
              errors={failedCount ?? 0}
              available={ERROR_PERIODS.has(period) && failuresReady && errorRate !== null}
              reason={errorRateReason}
            />
          ),
          invert: true,
          subtitle: failedCount === null
            ? "Failed attempts are only stored for 24h, 7d and 30d"
            : `${fmtInt(failedCount)} failed attempts`,
        },
      ]
    : [];

  if (loading && !data) return <SkeletonBlock />;

  if (error && !data) {
    return (
      <Card padding="none">
        <EmptyState
          icon="error"
          title="Load failed"
          description="Provider insights could not be loaded."
          actionLabel="Retry"
          onAction={() => setRefreshTick((n) => n + 1)}
        />
      </Card>
    );
  }

  const hasData = totals && totals.requests > 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SegmentedControl options={PERIODS} value={period} onChange={setPeriod} size="sm" />
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter by provider"
            value={provider || ""}
            onChange={(e) => { setProvider(e.target.value || null); }}
            options={providerOptions}
            className="w-full sm:w-48"
          />
          <Select
            aria-label="Filter by account"
            value={connectionId || ""}
            onChange={(e) => { setConnectionId(e.target.value || null); }}
            options={accountOptions}
            className="w-full sm:w-64"
          />
          {scoped ? (
            <button
              type="button"
              onClick={clearFilters}
              className="h-8 border border-w-10 px-2.5 text-[13px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-w-5"
            >
              Clear
            </button>
          ) : null}
        </div>
        <div className="ms-auto flex items-center gap-2 text-[11px] text-muted">
          {live ? <span className="live-dot size-2 bg-highlight" aria-hidden="true" /> : <span className="size-2 bg-faint" aria-hidden="true" />}
          <span className="font-mono uppercase tracking-[0.02em]">{live ? "Live" : "Paused"}</span>
          <button
            type="button"
            onClick={() => setLive((v) => !v)}
            className="h-7 border border-w-10 px-2 text-[12px] text-w-90 hover:border-w-16 hover:bg-w-5"
          >
            {live ? "Pause" : "Resume"}
          </button>
          <button
            type="button"
            onClick={() => setRefreshTick((n) => n + 1)}
            className="h-7 border border-w-10 px-2 text-[12px] text-w-90 hover:border-w-16 hover:bg-w-5"
          >
            Refresh
          </button>
        </div>
      </div>

      {error && data ? (
        <div className="flex items-center gap-2 border border-warning/30 bg-warning-soft px-3 py-2 text-[12px] text-warning">
          <span className="material-symbols-outlined text-[14px]">warning</span>
          {error} Showing last successful data.
        </div>
      ) : null}

      <div className="relative grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
        <Crosshairs />
        {stats.map((s) => (
          <StatTile key={s.label} label={s.label} value={s.value} subtitle={s.subtitle} className="min-w-0 gap-1.5">
            <Delta value={s.delta} invert={s.invert} />
          </StatTile>
        ))}
      </div>

      {!hasData ? (
        <Card padding="none">
          <EmptyState
            icon="insights"
            title="No usage yet"
            description="No requests were recorded for this period. Pick a longer period or check back after traffic arrives."
          />
        </Card>
      ) : (
        <>
          <ProvidersChart data={data} period={period} />
          <ProviderTable
            providers={data.providers || []}
            connectionId={connectionId}
            onSelectProvider={handleSelectProvider}
            onSelectAccount={handleSelectAccount}
            nowMs={lastUpdate || Date.now()}
          />
          {scoped ? (
            <WhoSection
              data={data}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
