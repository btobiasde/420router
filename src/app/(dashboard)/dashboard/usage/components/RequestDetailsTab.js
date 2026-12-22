"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import Card from "@/shared/components/Card";
import Button from "@/shared/components/Button";
import Drawer from "@/shared/components/Drawer";
import Input from "@/shared/components/Input";
import Select from "@/shared/components/Select";
import Pagination from "@/shared/components/Pagination";
import EmptyState from "@/shared/components/EmptyState";
import Badge from "@/shared/components/Badge";
import { Skeleton } from "@/shared/components/Loading";
import { cn } from "@/shared/utils/cn";
import { AI_PROVIDERS, getProviderByAlias } from "@/shared/constants/providers";
import { clientToolLabel, displayProviderForRequest } from "open-sse/utils/clientDetector.js";
import { getInputTokens, getOutputTokens, getCachedTokens, getCacheCreationTokens } from "./tokenDisplay";
import { fetchJson } from "@/shared/services/clientFetchCache";
import { formatDateTime, formatInt, formatMs } from "@/shared/utils/format";

const FILTER_DEBOUNCE_MS = 300;
const EMPTY_FILTERS = { provider: "", model: "", clientIp: "", startDate: "", endDate: "" };

let providerNameCache = null;
let providerNodesCache = null;

async function fetchProviderNames() {
  if (providerNameCache && providerNodesCache) {
    return { providerNameCache, providerNodesCache };
  }

  const nodesData = await fetchJson("/api/provider-nodes");
  const nodes = nodesData?.nodes || [];
  providerNodesCache = {};

  for (const node of nodes) {
    providerNodesCache[node.id] = node.name;
  }

  providerNameCache = {
    ...AI_PROVIDERS,
    ...providerNodesCache
  };

  return { providerNameCache, providerNodesCache };
}

function getProviderName(providerId, cache) {
  if (!providerId) return providerId;
  if (!cache) return providerId;

  const cached = cache[providerId];

  if (typeof cached === "string") {
    return cached;
  }

  if (cached?.name) {
    return cached.name;
  }

  const providerConfig = getProviderByAlias(providerId) || AI_PROVIDERS[providerId];
  return providerConfig?.name || providerId;
}

function isRedacted(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && value.redacted === true);
}

const PRE_CLASS = "max-h-[300px] max-w-full overflow-auto border border-w-10 bg-well p-3 font-mono text-[12px] text-w-90";

function RedactedNotice() {
  return (
    <div className="flex items-center gap-2 border border-w-10 bg-well px-3 py-4 text-[13px] text-muted">
      <span className="material-symbols-outlined text-[16px] text-icon">lock</span>
      Request content is not stored.
    </div>
  );
}

function JsonBlock({ value }) {
  if (isRedacted(value)) return <RedactedNotice />;
  if (value === undefined || value === null) {
    return <pre className={PRE_CLASS}>[No content]</pre>;
  }
  const text = typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  return <pre className={PRE_CLASS}>{text || "[No content]"}</pre>;
}

function CollapsibleSection({ title, children, defaultOpen = false, icon = null }) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className="border border-w-10">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        className="flex h-11 w-full items-center justify-between border-b border-w-8 bg-w-5 px-4 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10"
      >
        <span className="flex items-center gap-2">
          {icon && <span className="material-symbols-outlined text-[16px] text-icon">{icon}</span>}
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{title}</span>
        </span>
        <span className={cn(
          "material-symbols-outlined text-[18px] text-muted transition-transform duration-200",
          isOpen && "rotate-90"
        )}>
          chevron_right
        </span>
      </button>

      {isOpen && (
        <div className="p-4">
          {children}
        </div>
      )}
    </div>
  );
}

export default function RequestDetailsTab() {
  const [details, setDetails] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 20,
    totalItems: 0,
    totalPages: 0
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [providers, setProviders] = useState([]);
  const [providerNameCache, setProviderNameCache] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(EMPTY_FILTERS);
  const [newestAt, setNewestAt] = useState(null);
  const [newestLoaded, setNewestLoaded] = useState(false);

  const fetchProviders = useCallback(async () => {
    try {
      const res = await fetch("/api/usage/providers");
      const data = await res.json();
      setProviders(data.providers || []);

      const cache = await fetchProviderNames();
      setProviderNameCache(cache.providerNameCache);
    } catch (err) {
      console.error("Failed to fetch providers:", err);
    }
  }, []);

  const fetchNewest = useCallback(async () => {
    try {
      const res = await fetch("/api/usage/request-details?page=1&pageSize=1");
      const data = await res.json().catch(() => null);
      const first = data?.details?.[0];
      setNewestAt(first?.timestamp || null);
    } catch {
      setNewestAt(null);
    } finally {
      setNewestLoaded(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchProviders();
    fetchNewest();
  }, [fetchProviders, fetchNewest]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedFilters((prev) => {
        const same = Object.keys(EMPTY_FILTERS).every((key) => prev[key] === filters[key]);
        if (same) return prev;
        setPagination((p) => ({ ...p, page: 1 }));
        return filters;
      });
    }, FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [filters]);

  const fetchDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: pagination.page.toString(),
        pageSize: pagination.pageSize.toString()
      });
      if (appliedFilters.provider) params.append("provider", appliedFilters.provider);
      if (appliedFilters.model) params.append("model", appliedFilters.model);
      if (appliedFilters.clientIp) params.append("clientIp", appliedFilters.clientIp);
      if (appliedFilters.startDate) params.append("startDate", appliedFilters.startDate);
      if (appliedFilters.endDate) params.append("endDate", appliedFilters.endDate);

      const res = await fetch(`/api/usage/request-details?${params}`);
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = await res.json();

      setDetails(data.details || []);
      setPagination((prev) => ({ ...prev, ...data.pagination }));
    } catch (err) {
      console.error("Failed to fetch request details:", err);
      setError("Could not load request details.");
      setDetails([]);
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.pageSize, appliedFilters]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDetails();
  }, [fetchDetails]);

  const handleViewDetail = (detail) => {
    setSelectedDetail(detail);
    setIsDrawerOpen(true);
  };

  const handlePageChange = (newPage) => {
    setPagination((prev) => ({ ...prev, page: newPage }));
  };

  const handlePageSizeChange = (newPageSize) => {
    setPagination((prev) => ({ ...prev, pageSize: newPageSize, page: 1 }));
  };

  const handleClearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const hasFilters = Object.values(filters).some(Boolean);
  const inputWrap = "min-w-0";
  const selectOptions = providers.map((provider) => ({ value: provider.id, label: provider.name }));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Select
            label="Provider"
            options={selectOptions}
            value={filters.provider}
            onChange={(e) => setFilters({ ...filters, provider: e.target.value })}
            placeholder="All Providers"
            className={inputWrap}
            selectClassName="bg-well"
          />

          <Input
            id="model-filter"
            label="Model"
            value={filters.model}
            onChange={(e) => setFilters({ ...filters, model: e.target.value })}
            placeholder="e.g. claude-opus-5-5"
            className={inputWrap}
          />

          <Input
            id="client-ip-filter"
            label="Client IP"
            value={filters.clientIp}
            onChange={(e) => setFilters({ ...filters, clientIp: e.target.value })}
            placeholder="e.g. 203.0.113.10"
            className={inputWrap}
          />

          <Input
            id="start-date-filter"
            label="Start Date"
            type="datetime-local"
            value={filters.startDate}
            onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
            className={inputWrap}
          />

          <Input
            id="end-date-filter"
            label="End Date"
            type="datetime-local"
            value={filters.endDate}
            onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
            className={inputWrap}
          />

          <Button
            variant="secondary"
            onClick={handleClearFilters}
            disabled={!hasFilters}
            icon="filter_alt_off"
            className="w-full"
          >
            Clear
          </Button>
        </div>
      </Card>

      {newestLoaded ? (
        <div
          className="flex flex-wrap items-start gap-3 border border-warning/30 bg-warning-soft px-3 py-2.5 text-[12px] text-warning"
          role="status"
        >
          <span className="material-symbols-outlined shrink-0 text-[16px]" aria-hidden="true">warning</span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-w-90">
              {newestAt
                ? `Detailed request logging is off on the server (ENABLE_REQUEST_LOGS=false). The newest recorded request is from ${formatDateTime(newestAt)}.`
                : "Detailed request logging is off on the server (ENABLE_REQUEST_LOGS=false). No detailed requests have been recorded."}
            </span>
            <span className="text-warning">
              Requests after that date are not stored here.{" "}
              <Link href="/dashboard/usage?tab=errors" className="underline underline-offset-2 hover:text-foreground">
                Failed attempts are tracked in the Errors tab
              </Link>
              .
            </span>
          </div>
        </div>
      ) : null}

      <Card title="Request Details" padding="none" action={
        <span className="font-mono text-[11px] text-muted">{pagination.totalItems} total</span>
      }>
        {error ? (
          <div className="p-4">
            <EmptyState icon="error" title="Load failed" description={error} actionLabel="Retry" onAction={fetchDetails} />
          </div>
        ) : loading && details.length === 0 ? (
          <div className="flex flex-col gap-px bg-w-10">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="flex h-10 items-center gap-4 bg-surface px-4">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-20" />
                <Skeleton className="ml-auto h-3 w-28" />
              </div>
            ))}
          </div>
        ) : !loading && details.length === 0 ? (
          <div className="p-4">
            <EmptyState icon="receipt_long" title="No requests" description="No request details found for the current filters." />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="ui-table min-w-[960px]">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Client</th>
                    <th>Requested</th>
                    <th>Routed</th>
                    <th className="text-right">Input Tokens</th>
                    <th className="text-right">Cached</th>
                    <th className="text-right">Cache Creation</th>
                    <th className="text-right">Output Tokens</th>
                    <th>Latency</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {details.map((detail, index) => (
                    <tr key={`${detail.id}-${index}`}>
                      <td className="whitespace-nowrap font-mono text-[12px] text-w-70">
                        {new Date(detail.timestamp).toLocaleString()}
                      </td>
                      <td className="max-w-[160px] truncate">
                        <div className="truncate">{clientToolLabel(detail.clientTool) || "-"}</div>
                        {detail.clientIp ? <div className="truncate font-mono text-[11px] text-muted">{detail.clientIp}</div> : null}
                      </td>
                      <td className="max-w-[200px] truncate font-mono text-[12px] text-w-70" title={detail.requestedModel || detail.model}>
                        {detail.requestedModel || detail.model}
                      </td>
                      <td className="max-w-[220px] truncate" title={`${displayProviderForRequest(detail) || detail.provider}/${detail.model}`}>
                        <span className="font-medium">{getProviderName(displayProviderForRequest(detail) || detail.provider, providerNameCache)}</span>
                        <span className="font-mono text-[12px] text-muted"> / {detail.model}</span>
                      </td>
                      <td className="text-right font-mono text-[12px]">
                        {getInputTokens(detail.tokens).toLocaleString()}
                      </td>
                      <td className="text-right font-mono text-[12px] text-w-70">
                        {getCachedTokens(detail.tokens) > 0 ? getCachedTokens(detail.tokens).toLocaleString() : "-"}
                      </td>
                      <td className="text-right font-mono text-[12px] text-w-70">
                        {getCacheCreationTokens(detail.tokens) > 0 ? getCacheCreationTokens(detail.tokens).toLocaleString() : "-"}
                      </td>
                      <td className="text-right font-mono text-[12px]">
                        {getOutputTokens(detail.tokens).toLocaleString()}
                      </td>
                      <td className="text-[12px] text-muted">
                        <div className="flex flex-col gap-0.5">
                          <div>TTFT: <span className="font-mono text-w-70">{detail.latency?.ttft || 0}ms</span></div>
                          <div>Total: <span className="font-mono text-w-70">{detail.latency?.total || 0}ms</span></div>
                        </div>
                      </td>
                      <td className="text-right">
                        <Button variant="outline" size="sm" onClick={() => handleViewDetail(detail)}>
                          Detail
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={pagination.page}
              pageSize={pagination.pageSize}
              totalItems={pagination.totalItems}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
              className="border-t border-w-5 px-4"
            />
          </>
        )}
      </Card>

      <Drawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title="Request Details"
        width="lg"
      >
        {selectedDetail && (
          <div className="flex flex-col gap-6">
            <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 border border-w-10 bg-well p-4 text-[13px] sm:grid-cols-2">
              <div className="min-w-0">
                <div className="ui-kicker">ID</div>
                <div className="break-all font-mono text-[12px] text-w-90">{selectedDetail.id}</div>
              </div>
              <div>
                <div className="ui-kicker">Timestamp</div>
                <div className="font-mono text-[12px] text-w-90">{new Date(selectedDetail.timestamp).toLocaleString()}</div>
              </div>
              <div>
                <div className="ui-kicker">Client</div>
                <div className="text-w-90">
                  {clientToolLabel(selectedDetail.clientTool) || "-"}
                  {selectedDetail.clientIp ? <span className="font-mono text-[12px] text-w-70"> ({selectedDetail.clientIp})</span> : null}
                </div>
              </div>
              <div>
                <div className="ui-kicker">Requested</div>
                <div className="font-mono text-[12px] text-w-90">{selectedDetail.requestedModel || selectedDetail.model}</div>
              </div>
              <div>
                <div className="ui-kicker">Provider</div>
                <div className="text-w-90">{getProviderName(displayProviderForRequest(selectedDetail) || selectedDetail.provider, providerNameCache)}</div>
              </div>
              <div className="min-w-0">
                <div className="ui-kicker">Routed</div>
                <div className="truncate text-w-90">
                  {getProviderName(selectedDetail.provider, providerNameCache)}
                  <span className="font-mono text-[12px] text-w-70"> / {selectedDetail.model}</span>
                </div>
              </div>
              <div>
                <div className="ui-kicker">Status</div>
                <Badge variant={selectedDetail.status === "success" ? "success" : "danger"} dot>
                  {selectedDetail.status}
                </Badge>
              </div>
              <div>
                <div className="ui-kicker">Latency</div>
                <div className="font-mono text-[12px] text-w-90">
                  TTFT {selectedDetail.latency?.ttft || 0}ms / Total {selectedDetail.latency?.total || 0}ms
                </div>
              </div>
              <div>
                <div className="ui-kicker">Input Tokens</div>
                <div className="font-mono text-[12px] text-w-90">{getInputTokens(selectedDetail.tokens).toLocaleString()}</div>
              </div>
              {getCachedTokens(selectedDetail.tokens) > 0 && (
                <div>
                  <div className="ui-kicker">Cached Tokens</div>
                  <div className="font-mono text-[12px] text-w-90">{getCachedTokens(selectedDetail.tokens).toLocaleString()}</div>
                </div>
              )}
              {getCacheCreationTokens(selectedDetail.tokens) > 0 && (
                <div>
                  <div className="ui-kicker">Cache Creation</div>
                  <div className="font-mono text-[12px] text-w-90">{getCacheCreationTokens(selectedDetail.tokens).toLocaleString()}</div>
                </div>
              )}
              <div>
                <div className="ui-kicker">Output Tokens</div>
                <div className="font-mono text-[12px] text-w-90">{getOutputTokens(selectedDetail.tokens).toLocaleString()}</div>
              </div>
            </div>

            {selectedDetail.pxpipe && (
              <div className="border border-w-10 p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className="material-symbols-outlined text-[16px] text-icon">image</span>
                  <span className="ui-kicker">PXPIPE</span>
                  <Badge variant={selectedDetail.pxpipe.applied ? "success" : "warning"} dot>
                    {selectedDetail.pxpipe.applied ? "Activated" : "Skipped"}
                  </Badge>
                </div>
                {selectedDetail.pxpipe.applied ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <div className="ui-kicker">Original (est.)</div>
                      <div className="font-mono text-[12px] text-w-90">{(selectedDetail.pxpipe.tokensBeforeEst || 0).toLocaleString()} tokens</div>
                    </div>
                    <div>
                      <div className="ui-kicker">Compressed (est.)</div>
                      <div className="font-mono text-[12px] text-w-90">{(selectedDetail.pxpipe.tokensAfterEst || 0).toLocaleString()} tokens</div>
                    </div>
                    <div>
                      <div className="ui-kicker">Saved</div>
                      <div className="font-mono text-[12px] text-highlight">{selectedDetail.pxpipe.savedPct || 0}%</div>
                    </div>
                    <div>
                      <div className="ui-kicker">Images</div>
                      <div className="font-mono text-[12px] text-w-90">{selectedDetail.pxpipe.imageCount || 0} ({selectedDetail.pxpipe.durationMs || 0}ms)</div>
                    </div>
                  </div>
                ) : (
                  <p className="text-[13px] text-muted">
                    Reason: <span className="font-mono text-w-70">{selectedDetail.pxpipe.reason}</span>
                    {selectedDetail.pxpipe.detail ? ` - ${selectedDetail.pxpipe.detail}` : ""}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col gap-4">
              <CollapsibleSection title="1. Client Request (Input)" defaultOpen={true} icon="input">
                <JsonBlock value={selectedDetail.request} />
              </CollapsibleSection>

              {selectedDetail.providerRequest && (
                <CollapsibleSection title="2. Provider Request (Translated)" icon="translate">
                  <JsonBlock value={selectedDetail.providerRequest} />
                </CollapsibleSection>
              )}

              {selectedDetail.providerResponse && (
                <CollapsibleSection title="3. Provider Response (Raw)" icon="data_object">
                  <JsonBlock value={selectedDetail.providerResponse} />
                </CollapsibleSection>
              )}

              <CollapsibleSection title="4. Client Response (Final)" defaultOpen={true} icon="output">
                {isRedacted(selectedDetail.response) ? (
                  <RedactedNotice />
                ) : (
                  <>
                    {selectedDetail.response?.thinking && (
                      <div className="mb-4">
                        <div className="mb-2 flex items-center gap-2">
                          <span className="material-symbols-outlined text-[16px] text-icon">psychology</span>
                          <span className="ui-kicker">Thinking Process</span>
                        </div>
                        <pre className="max-h-[200px] max-w-full overflow-auto border border-warning/30 bg-warning-soft p-3 font-mono text-[12px] text-w-90">
                          {selectedDetail.response.thinking}
                        </pre>
                      </div>
                    )}

                    <div className="ui-kicker mb-2">Content</div>
                    <JsonBlock value={selectedDetail.response?.content} />
                  </>
                )}
              </CollapsibleSection>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
