"use client";

import { useCallback, useEffect, useState } from "react";
import ProviderIcon from "@/shared/components/ProviderIcon";
import Card from "@/shared/components/Card";
import Tooltip from "@/shared/components/Tooltip";
import { Button, EmptyState, PageHeader, Skeleton, Spinner } from "@/shared/components/ui";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import QuotaTable from "./QuotaTable";
import ClaudeLimitsPanel from "./ClaudeLimitsPanel";
import {
  buildLoadingState,
  filterQuotaStateByConnections,
  filterQuotasByVisibility,
  getConnectionLabel,
  getSafePagination,
  parseQuotaData,
} from "./utils";

const PAGE_SIZE = 20;

function providerLabel(providerId, nodeNames) {
  return nodeNames?.[providerId] || AI_PROVIDERS[providerId]?.name || providerId;
}

export default function OperatorLimits() {
  const [connections, setConnections] = useState([]);
  const [quotaData, setQuotaData] = useState({});
  const [loading, setLoading] = useState({});
  const [errors, setErrors] = useState({});
  const [nodeNames, setNodeNames] = useState({});
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 });

  const fetchConnections = useCallback(async (targetPage) => {
    try {
      const params = new URLSearchParams({ page: String(targetPage), pageSize: String(PAGE_SIZE), accountStatus: "all", sort: "priority" });
      const res = await fetch(`/api/providers/client?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to fetch connections");
      const data = await res.json();
      const list = data.connections || [];
      setConnections(list);
      setPagination(getSafePagination(data.pagination, PAGE_SIZE));
      setFailed(false);
      return list;
    } catch {
      setConnections([]);
      setPagination({ page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 });
      setFailed(true);
      return [];
    }
  }, []);

  const fetchQuota = useCallback(async (connectionId, provider, { force = false } = {}) => {
    setLoading((prev) => ({ ...prev, [connectionId]: true }));
    setErrors((prev) => ({ ...prev, [connectionId]: null }));
    try {
      const res = await fetch(`/api/usage/${connectionId}${force ? "?force=1" : ""}`, { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 404) return;
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) {
          setQuotaData((prev) => ({ ...prev, [connectionId]: { quotas: [], message: body.error || "Unauthorized" } }));
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setQuotaData((prev) => ({
        ...prev,
        [connectionId]: { quotas: parseQuotaData(provider, data), plan: data.plan || null, message: data.message || null, raw: data },
      }));
    } catch (error) {
      setErrors((prev) => ({ ...prev, [connectionId]: error.message || "Failed to fetch quota" }));
    } finally {
      setLoading((prev) => ({ ...prev, [connectionId]: false }));
    }
  }, []);

  useEffect(() => {
    fetch("/api/provider-nodes", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { nodes: [] }))
      .then((data) => {
        const map = {};
        for (const node of data.nodes || []) if (node.prefix) map[node.prefix] = node.name;
        setNodeNames(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setConnectionsLoading(true);
      const list = await fetchConnections(page);
      if (cancelled) return;
      setConnectionsLoading(false);
      setLoading(buildLoadingState(list));
      setErrors((prev) => filterQuotaStateByConnections(prev, list));
      setQuotaData((prev) => filterQuotaStateByConnections(prev, list));
      await Promise.all(list.map((conn) => fetchQuota(conn.id, conn.provider)));
    };
    run();
    return () => { cancelled = true; };
  }, [fetchConnections, fetchQuota, page]);

  const totalPages = pagination.totalPages || 1;

  return (
    <PageHeader title="Limits" description="Provider quota limits, remaining usage and reset windows" count={pagination.total || undefined}>
      {failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
          Limits could not be loaded.
          <Button size="xs" variant="secondary" onClick={() => fetchConnections(page)}>Retry</Button>
        </div>
      ) : connectionsLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <Card key={i} padding="none" className="min-w-0">
              <div className="flex flex-col gap-2 px-4 py-4">
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-1.5 w-full" />
                <Skeleton className="h-3 w-1/4" />
                <Skeleton className="h-1.5 w-2/3" />
              </div>
            </Card>
          ))}
        </div>
      ) : !connections.length ? (
        <EmptyState icon="data_usage" title="No accounts" description="No account with quota is connected." />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {connections.map((conn) => {
              const quota = quotaData[conn.id];
              const isLoading = loading[conn.id];
              const error = errors[conn.id];
              const isInactive = conn.isActive === false;
              const rawQuotas = (quota?.quotas || []).filter((row) => !(row.name === "error" && row.message));
              const visibleQuotas = filterQuotasByVisibility(conn.provider, rawQuotas, {});

              return (
                <Card key={conn.id} padding="none" className={`min-w-0 ${isInactive ? "opacity-60" : ""}`}>
                  <div className="border-b border-w-8 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden bg-w-5">
                          <ProviderIcon src={`/providers/${conn.provider}.png`} alt={conn.provider} size={32} className="object-contain" fallbackText={conn.provider?.slice(0, 2).toUpperCase() || "PR"} />
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate text-[13px] font-medium text-foreground">{providerLabel(conn.provider, nodeNames)}</h3>
                          {getConnectionLabel(conn) ? <p className="truncate text-[12px] text-muted">{getConnectionLabel(conn)}</p> : null}
                        </div>
                      </div>
                      <Tooltip text="Refresh quota">
                        <button
                          type="button"
                          onClick={() => fetchQuota(conn.id, conn.provider, { force: true })}
                          disabled={isLoading}
                          aria-label="Refresh quota"
                          className="flex size-8 items-center justify-center text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground disabled:opacity-50"
                        >
                          {isLoading ? <Spinner size="sm" className="text-muted" /> : <span className="material-symbols-outlined text-[18px] text-muted">refresh</span>}
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                  <div className="px-2 py-1.5">
                    {isLoading ? (
                      <div className="flex flex-col gap-2 px-1 py-2">
                        <Skeleton className="h-3 w-1/3" />
                        <Skeleton className="h-1.5 w-full" />
                        <Skeleton className="h-3 w-1/4" />
                        <Skeleton className="h-1.5 w-2/3" />
                      </div>
                    ) : error || (quota?.message && !rawQuotas.length) ? (
                      <div className="flex items-center justify-between gap-3 px-2 py-3">
                        <p className="text-[12px] text-w-70" title={error || quota.message}>{isInactive ? "Account is switched off" : "Usage could not be loaded"}</p>
                        {!isInactive && <Button size="xs" variant="secondary" onClick={() => fetchQuota(conn.id, conn.provider, { force: true })}>Retry</Button>}
                      </div>
                    ) : conn.provider === "claude" && quota?.raw?.limits?.length ? (
                      <ClaudeLimitsPanel
                        limits={quota.raw.limits}
                        resetCredits={quota.raw.resetCredits}
                        weeklyBreakdown={quota.raw.weeklyBreakdown}
                        usageCaps={quota.raw.usageCaps}
                        usageCapState={quota.raw.usageCapState}
                      />
                    ) : (
                      <QuotaTable quotas={visibleQuotas} compact sortMode="default" />
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 border border-w-10 bg-surface px-4 py-2.5 font-mono text-[11px] text-muted">
              <span>Page {pagination.page} / {totalPages}</span>
              <div className="flex items-center gap-1.5">
                <Button size="xs" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</Button>
                <Button size="xs" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </PageHeader>
  );
}
