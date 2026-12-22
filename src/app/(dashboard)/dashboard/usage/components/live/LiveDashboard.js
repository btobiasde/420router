"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, PageHeader, Skeleton } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { OTHER_KEY, fmtClock, fmtInt, modelColorAt, modelKeyLabel, useLiveFeed, useLiveUsage, usePrefersReducedMotion } from "./useLiveUsage";
import { LiveStatus, LiveActions } from "./LiveHeader";
import { KpiStrip } from "./KpiStrip";
import ThroughputChart from "./ThroughputChart";
import { LatencyPanel } from "./LatencyPanel";
import { ModelTable } from "./ModelTable";
import AccountTable from "./AccountTable";
import SessionsList from "./SessionsList";
import { RouterHealthPanel } from "./RouterHealthPanel";
import { CachePanel } from "./CachePanel";
import { ActivityFeed } from "./ActivityFeed";

const FOOTER_TEXT =
  "Session-tracked requests only. Warmups without a user turn are excluded. Account shows the account of the final attempt. Data retained in memory for this process.";

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function LoadingSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-24 motion-reduce:animate-none" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Skeleton className="h-64 motion-reduce:animate-none" />
        </div>
        <Skeleton className="h-64 motion-reduce:animate-none" />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Skeleton className="h-48 motion-reduce:animate-none" />
        </div>
        <Skeleton className="h-48 motion-reduce:animate-none" />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Skeleton className="h-48 motion-reduce:animate-none" />
        <Skeleton className="h-48 motion-reduce:animate-none" />
        <Skeleton className="h-48 motion-reduce:animate-none" />
      </div>
      <Skeleton className="h-48 motion-reduce:animate-none" />
    </div>
  );
}

const MemoKpiStrip = memo(KpiStrip);
const MemoLatencyPanel = memo(LatencyPanel);
const MemoThroughputChart = memo(ThroughputChart);
const MemoModelTable = memo(ModelTable);
const MemoAccountTable = AccountTable;
const MemoSessionsList = SessionsList;
const MemoRouterHealthPanel = memo(RouterHealthPanel);
const MemoCachePanel = memo(CachePanel);
const MemoActivityFeed = memo(ActivityFeed);

export default function LiveDashboard() {
  const [minutes, setMinutes] = useState(60);
  const [paused, setPaused] = useState(false);
  const [selectedModel, setSelectedModel] = useState(null);
  const [connectionFilter, setConnectionFilter] = useState(null);
  const [hoverModel, setHoverModel] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [cpuHistory, setCpuHistory] = useState([]);
  const refreshingRef = useRef(false);

  const { data, loading, error, stale, lastSuccessAt, now, refetch, limitsById } = useLiveUsage({
    minutes,
    connectionId: connectionFilter,
    paused,
  });
  const { recentRequests, errorProvider, pending, connected } = useLiveFeed({ paused, data });
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const cpuPct = data?.router?.cpuPct;
    if (!lastSuccessAt || !isFiniteNumber(cpuPct)) return;
    setCpuHistory((prev) => [...prev, cpuPct].slice(-60));
  }, [data, lastSuccessAt]);

  const hasData = Boolean(data);
  const showSkeleton = !hasData && loading;
  const staleUi = stale && !paused;
  const showBanner = !paused && Boolean(error || staleUi) && (hasData || !loading || Boolean(error));

  const handleRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await refetch();
    } catch {
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [refetch]);

  const handleTogglePaused = useCallback(() => {
    const next = !paused;
    setPaused(next);
    setHoverModel(null);
    if (!next) {
      void handleRefresh();
    }
  }, [handleRefresh, paused]);

  const handleToggleModel = useCallback((model) => {
    setSelectedModel((prev) => (prev === model ? null : model));
  }, []);

  const handleHoverModel = useCallback((model) => {
    setHoverModel(model ?? null);
  }, []);

  const handleSelectAccount = useCallback((connectionId) => {
    const next = connectionId && connectionFilter === connectionId ? null : connectionId ?? null;
    setConnectionFilter(next);
    if (next) {
      setSelectedModel(null);
      setHoverModel(null);
    }
  }, [connectionFilter]);

  const clearAccountFilter = useCallback(() => {
    setConnectionFilter(null);
  }, []);

  const clearFilters = useCallback(() => {
    setConnectionFilter(null);
    setSelectedModel(null);
    setHoverModel(null);
  }, []);

  const hasActiveFilter = Boolean(connectionFilter || selectedModel);

  const onWrapperKeyDown = useCallback(
    (event) => {
      if (event.key !== "Escape" || !hasActiveFilter) return;
      const target = event.target;
      if (target && typeof target.closest === "function" && target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      clearFilters();
    },
    [clearFilters, hasActiveFilter]
  );

  const summary = data?.summary ?? null;
  const series = useMemo(() => (Array.isArray(data?.series) ? data.series : []), [data?.series]);
  const models = useMemo(() => (Array.isArray(data?.models) ? data.models : []), [data?.models]);
  const byModel = useMemo(() => (Array.isArray(data?.byModel) ? data.byModel : []), [data?.byModel]);
  const byAccount = useMemo(() => (Array.isArray(data?.byAccount) ? data.byAccount : []), [data?.byAccount]);
  const sessions = useMemo(() => (Array.isArray(data?.sessions) ? data.sessions : []), [data?.sessions]);

  const colorIndexByModel = useMemo(() => {
    const map = {};
    models.forEach((key, index) => {
      if (typeof key === "string") map[key] = index;
    });
    return map;
  }, [models]);

  const modelIsKnown = useMemo(() => {
    if (!selectedModel) return true;
    if (selectedModel === OTHER_KEY) return models.includes(OTHER_KEY);
    return models.includes(selectedModel) || byModel.some((row) => row && row.model === selectedModel);
  }, [selectedModel, models, byModel]);

  useEffect(() => {
    if (!hasData) return;
    if (selectedModel && !modelIsKnown) {
      setSelectedModel(null);
      setHoverModel(null);
    }
  }, [hasData, modelIsKnown, selectedModel]);

  useEffect(() => {
    if (!hasData || !hoverModel) return;
    const hoverKnown =
      hoverModel === OTHER_KEY
        ? models.includes(OTHER_KEY)
        : models.includes(hoverModel) || byModel.some((row) => row && row.model === hoverModel);
    if (!hoverKnown) setHoverModel(null);
  }, [byModel, hasData, hoverModel, models]);

  const activeAccount = useMemo(() => {
    if (!connectionFilter) return null;
    return byAccount.find((row) => row && row.connectionId === connectionFilter) ?? null;
  }, [byAccount, connectionFilter]);

  const dataSince = data?.dataSince ?? null;
  const windowStartMs = useMemo(() => {
    const generatedAtMs = data?.generatedAt ? Date.parse(data.generatedAt) : NaN;
    const base = Number.isFinite(generatedAtMs) ? generatedAtMs : now;
    const windowMinutes = isFiniteNumber(data?.windowMinutes) ? data.windowMinutes : minutes;
    return base - windowMinutes * 60000;
  }, [data?.generatedAt, data?.windowMinutes, minutes, now]);

  const showDataSince = useMemo(() => {
    if (!dataSince) return false;
    const sinceMs = Date.parse(dataSince);
    if (!Number.isFinite(sinceMs)) return false;
    return sinceMs - windowStartMs > 2 * 60000;
  }, [dataSince, windowStartMs]);

  const modelChipLabel = selectedModel ? modelKeyLabel(selectedModel) : "";
  const modelChipColorIndex = selectedModel && selectedModel !== OTHER_KEY ? colorIndexByModel[selectedModel] : undefined;
  const accountChipLabel = activeAccount?.name || (connectionFilter ? String(connectionFilter).slice(0, 8) : "");

  const bannerMessage = error
    ? hasData
      ? "Live data could not be refreshed. Showing the last successful values."
      : "Live data could not be loaded."
    : "Live data is stale. Reconnecting automatically - showing the last successful values.";

  return (
    <div
      className="flex flex-col gap-4"
      aria-busy={loading && !hasData ? true : undefined}
      onKeyDown={onWrapperKeyDown}
    >
      <PageHeader
        title="Live"
        description="Real-time requests, throughput, latency and account activity"
        actions={
          <LiveActions
            minutes={minutes}
            onMinutesChange={setMinutes}
            paused={paused}
            onTogglePaused={handleTogglePaused}
            onRefresh={handleRefresh}
            refreshing={refreshing}
          />
        }
      >
        <LiveStatus
          paused={paused}
          stale={staleUi}
          error={error}
          lastSuccessAt={lastSuccessAt}
          now={now}
          connected={connected}
          dataSince={dataSince}
        />
      </PageHeader>

      {showBanner && (
        <div
          role="alert"
          className="fade-in flex flex-wrap items-center gap-2 bg-danger-soft px-3 py-2 text-[12px] text-danger"
        >
          <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[16px]">
            error
          </span>
          <span className="min-w-0 flex-1">{bannerMessage}</span>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            icon="refresh"
            onClick={handleRefresh}
            disabled={refreshing}
            aria-label="Retry loading live data"
            className="shrink-0 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
          >
            Retry
          </Button>
        </div>
      )}

      {hasActiveFilter && (
        <div className="fade-in flex flex-wrap items-center gap-2" aria-label="Active filters">
          <span className="text-[11px] font-medium tracking-tight text-muted">Filtered by</span>
          {selectedModel && (
            <span className="inline-flex items-center gap-1">
              <Badge variant="primary" size="md">
                <span aria-hidden="true" className="material-symbols-outlined text-[12px]">
                  category
                </span>
                Model: <span className="max-w-[220px] truncate" title={modelChipLabel}>{modelChipLabel}</span>
                {modelIsKnown && isFiniteNumber(modelChipColorIndex) ? (
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 "
                    style={{ backgroundColor: modelColorAt(modelChipColorIndex) }}
                  />
                ) : null}
              </Badge>
              <button
                type="button"
                onClick={() => {
                  setSelectedModel(null);
                  setHoverModel(null);
                }}
                aria-label={`Clear model filter ${modelChipLabel}`}
                title="Clear model filter"
                className="inline-flex size-6 items-center justify-center text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 hover:text-w-90 active:bg-w-10 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 focus-visible:outline-none"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                  close
                </span>
              </button>
            </span>
          )}
          {connectionFilter && (
            <span className="inline-flex items-center gap-1">
              <Badge variant="primary" size="md">
                <span aria-hidden="true" className="material-symbols-outlined text-[12px]">
                  cloud
                </span>
                Account: <span className="max-w-[220px] truncate" title={accountChipLabel}>{accountChipLabel}</span>
              </Badge>
              <button
                type="button"
                onClick={clearAccountFilter}
                aria-label={`Clear account filter ${accountChipLabel}`}
                title="Clear account filter"
                className="inline-flex size-6 items-center justify-center text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 hover:text-w-90 active:bg-w-10 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 focus-visible:outline-none"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                  close
                </span>
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={clearFilters}
            aria-label="Clear all filters"
            title="Clear all filters (Escape)"
            className="inline-flex h-6 items-center gap-1 px-1.5 text-[11px] font-medium tracking-tight text-muted underline decoration-dotted underline-offset-4 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-w-90 active:opacity-80 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 focus-visible:outline-none"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[12px]">
              filter_alt_off
            </span>
            Clear all
          </button>
          <span className="hidden text-[11px] text-faint sm:inline">Press Escape to clear</span>
        </div>
      )}

      <div className={cn("flex flex-col gap-4", !reducedMotion && !showSkeleton && hasData && "fade-in")}>
        <div className={cn("flex flex-col gap-4 transition-opacity duration-200 motion-reduce:transition-none", staleUi && "opacity-60", paused && "opacity-70")}>
        {showSkeleton ? (
          <div aria-busy="true">
            <span role="status" aria-live="polite" className="sr-only">
              Loading live data
            </span>
            <LoadingSkeleton />
          </div>
        ) : !hasData ? (
          <div className="fade-in flex flex-col items-center px-4 py-16 text-center">
            <span className="flex size-12 items-center justify-center bg-w-10 text-foreground">
              <span aria-hidden="true" className="material-symbols-outlined text-[24px]">
                cloud_off
              </span>
            </span>
            <p className="mt-4 text-[15px] font-medium tracking-tight text-w-90">Live data is unavailable</p>
            <p className="mt-1 max-w-md text-[13px] leading-relaxed text-muted">
              The live feed could not be loaded. Check your connection and try again - polling will retry automatically.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon="refresh"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Retry loading live data"
              className="mt-4 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
            >
              Retry
            </Button>
          </div>
        ) : (
          <>
            <MemoKpiStrip summary={summary} series={series} paused={paused} minutes={minutes} />

            <div className="grid gap-4 xl:grid-cols-3">
              <div className="min-w-0 xl:col-span-2">
                <MemoThroughputChart
                  series={series}
                  models={models}
                  isolatedModel={selectedModel}
                  hoveredModel={hoverModel}
                  onHoverModel={handleHoverModel}
                  onToggleModel={handleToggleModel}
                  filterActive={Boolean(connectionFilter)}
                  minutes={minutes}
                  windowMinutes={data?.windowMinutes}
                />
              </div>
              <MemoLatencyPanel latency={data?.latency ?? null} isolatedModel={selectedModel} colorIndexByModel={colorIndexByModel} />
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <div className="min-w-0 xl:col-span-2">
                <MemoModelTable
                  byModel={byModel}
                  isolatedModel={selectedModel}
                  hoveredModel={hoverModel}
                  onHoverModel={handleHoverModel}
                  onToggleModel={handleToggleModel}
                  minutes={minutes}
                />
              </div>
              <MemoAccountTable
                byAccount={byAccount}
                limitsById={limitsById}
                activeConnectionId={connectionFilter}
                onSelectAccount={handleSelectAccount}
                loading={false}
                minutes={minutes}
              />
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <MemoSessionsList sessions={sessions} loading={false} now={now} className="order-2 min-w-0 xl:order-1" />
              <div className="order-1 flex min-w-0 flex-col gap-4 xl:order-2 xl:col-span-2">
                <MemoRouterHealthPanel router={data?.router ?? null} drain={data?.drain ?? null} cpuHistory={cpuHistory} />
                <MemoCachePanel cache={data?.cache ?? null} rewrites={summary?.rewrites} summary={summary} />
              </div>
            </div>

            <MemoActivityFeed recentRequests={recentRequests} errorProvider={errorProvider} pending={pending} connected={connected} />
          </>
        )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-faint">{FOOTER_TEXT}</p>
        {showDataSince && (
          <Badge variant="default" size="sm" className="shrink-0 tabular-nums" title={`Tracking since ${fmtClock(dataSince)}`}>
            <span aria-hidden="true" className="material-symbols-outlined text-[12px]">
              schedule
            </span>
            Data since {fmtClock(dataSince)}
          </Badge>
        )}
        {hasData && isFiniteNumber(summary?.rewrites) ? (
          <span className="shrink-0 text-[11px] tabular-nums text-faint" title="Cumulative rewrites across the currently listed active sessions">
            {fmtInt(summary.rewrites)} rewrites in active sessions
          </span>
        ) : null}
      </div>
    </div>
  );
}
