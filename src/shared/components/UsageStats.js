"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { FREE_PROVIDERS, AI_PROVIDERS } from "@/shared/constants/providers";
import Select from "@/shared/components/Select";
import { Spinner } from "@/shared/components/Loading";

// Keep providers without serviceKinds (default LLM) or with "llm" in serviceKinds
function isLLMProvider(id) {
  const p = AI_PROVIDERS[id];
  if (!p?.serviceKinds) return true;
  return p.serviceKinds.includes("llm");
}
import Badge from "./Badge";
import Card from "./Card";
import ProviderIcon from "./ProviderIcon";
import { clientToolLabel, CLIENT_TOOL_TO_PROVIDER, displayProviderForRequest } from "open-sse/utils/clientDetector.js";
import useProviderNames from "@/shared/hooks/useProviderNames";
import OverviewCards from "@/app/(dashboard)/dashboard/usage/components/OverviewCards";
import UsageTable, { fmt, fmtTime } from "@/app/(dashboard)/dashboard/usage/components/UsageTable";
import dynamic from "next/dynamic";
import ApiKeyUsageCards from "@/app/(dashboard)/dashboard/usage/components/ApiKeyUsageCards";
import { formatCompact, formatInt } from "@/shared/utils/format";
const RoutingMapSection = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/RoutingMapSection"), { ssr: false });
const UsageChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/UsageChart"), { ssr: false });
const ProviderBarChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderBarChart"), { ssr: false });
const TopModelsChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/TopModelsChart"), { ssr: false });

function timeAgo(timestamp) {
  const diff = Math.floor((Date.now() - new Date(timestamp)) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// Auto-update time display every second without re-rendering parent
function TimeAgo({ timestamp }) {
  const [, setTick] = useState(0);
  
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  
  return <>{timeAgo(timestamp)}</>;
}

function resolveProviderInfo(id) {
  if (!id) return { id: "", name: "-" };
  const key = String(id);
  const info = AI_PROVIDERS[key]
    || AI_PROVIDERS[key.toLowerCase()]
    || Object.values(AI_PROVIDERS).find((p) => p.alias === key || p.uiAlias === key);
  return {
    id: info?.id || key.toLowerCase(),
    name: info?.name || id,
  };
}

function RecentRequests({ requests = [] }) {
  const providerName = useProviderNames();
  return (
    <Card className="flex min-w-0 flex-col overflow-hidden" padding="none">
      <div className="flex min-h-11 shrink-0 items-center gap-3 border-b border-w-10 px-4 py-1.5">
        <h3 className="flex min-w-0 items-center gap-2 font-mono text-[11px] font-medium uppercase leading-4 tracking-[0.02em] text-w-90">
          <span className="shrink-0 font-normal" aria-hidden="true"><span className="tracking-[-2px] opacity-35">/</span>/</span>
          <span className="truncate">Recent requests</span>
        </h3>
        <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted">{requests.length}</span>
      </div>

      {!requests.length ? (
        <div className="flex flex-1 items-center justify-center px-4 py-10 text-center text-[13px] text-muted">No requests yet.</div>
      ) : (
        <ul className="flex max-h-[440px] min-h-0 flex-1 flex-col overflow-y-auto">
          {requests.map((r, i) => {
            const ok = !r.status || r.status === "ok" || r.status === "success";
            const client = clientToolLabel(r.clientTool);
            const routed = `${r.provider || ""}/${r.model || ""}`.replace(/^\/|\/$/g, "");
            const rewritten = !!(r.requestedModel && r.requestedModel !== r.model);
            const rawProvider = displayProviderForRequest(r);
            const provider = resolveProviderInfo(rawProvider);
            const nodeName = providerName(rawProvider);
            const providerLabel = nodeName && nodeName !== rawProvider ? nodeName : provider.name;
            const prompt = formatCompact(r.promptTokens);
            const completion = formatCompact(r.completionTokens);
            return (
              <li
                key={i}
                className="flex min-w-0 items-start gap-2.5 border-b border-w-5 px-4 py-2 last:border-b-0 hover:bg-w-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
              >
                <span className={`mt-1.5 block size-1.5 shrink-0 ${ok ? "bg-highlight" : "bg-danger"}`} aria-hidden="true" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-mono text-[12px] text-w-90" title={rewritten ? `requested ${r.requestedModel}, served ${routed}` : r.model}>
                    {r.model || "-"}
                  </span>
                  {rewritten ? (
                    <span className="truncate font-mono text-[11px] text-muted" title={`requested ${r.requestedModel}`}>
                      requested {r.requestedModel}
                    </span>
                  ) : null}
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
                    <span className="inline-flex min-w-0 items-center gap-1" title={providerLabel}>
                      {provider.id ? (
                        <ProviderIcon
                          src={`/providers/${provider.id}.png`}
                          alt=""
                          size={12}
                          className="shrink-0 rounded-none object-contain"
                          fallbackText={providerLabel.slice(0, 1)}
                        />
                      ) : null}
                      <span className="truncate">{providerLabel}</span>
                    </span>
                    {client ? <span className="truncate" title={client}>{client}</span> : null}
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                  <span className="whitespace-nowrap font-mono text-[11px] tabular-nums" title={`${formatInt(r.promptTokens)} in / ${formatInt(r.completionTokens)} out`}>
                    <span className="text-highlight">{prompt}↑</span>
                    <span className="text-muted"> </span>
                    <span className="text-foreground">{completion}↓</span>
                  </span>
                  <span className="whitespace-nowrap text-[11px] text-muted"><TimeAgo timestamp={r.timestamp} /></span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function sortData(dataMap, pendingMap = {}, sortBy, sortOrder) {
  return Object.entries(dataMap || {})
    .map(([key, data]) => {
      const totalTokens = (data.promptTokens || 0) + (data.completionTokens || 0);
      const totalCost = data.cost || 0;
      // ponytail: cost split is a token-share allocation of the (rate-accurate)
      // server total, not a per-rate recompute. cached is a subset of prompt, so
      // peel it out of the input share. Upgrade to a stored per-component cost
      // breakdown if exact cached-rate cost display is needed.
      const cachedTokens = data.cachedTokens || 0;
      const nonCachedInput = Math.max(0, (data.promptTokens || 0) - cachedTokens);
      const inputCost = totalTokens > 0 ? nonCachedInput * (totalCost / totalTokens) : 0;
      const cachedCost = totalTokens > 0 ? cachedTokens * (totalCost / totalTokens) : 0;
      const outputCost = totalTokens > 0 ? (data.completionTokens || 0) * (totalCost / totalTokens) : 0;
      return { ...data, key, totalTokens, totalCost, inputCost, cachedCost, outputCost, pending: pendingMap[key] || 0 };
    })
    .sort((a, b) => {
      let valA = a[sortBy];
      let valB = b[sortBy];
      if (typeof valA === "string") valA = valA.toLowerCase();
      if (typeof valB === "string") valB = valB.toLowerCase();
      if (valA < valB) return sortOrder === "asc" ? -1 : 1;
      if (valA > valB) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
}

function getGroupKey(item, keyField) {
  switch (keyField) {
    case "rawModel": return item.rawModel || "Unknown Model";
    case "accountName": return item.accountName || `Account ${item.connectionId?.slice(0, 8)}...` || "Unknown Account";
    case "keyName": return item.apiKeyMasked ? `${item.keyName} (${item.apiKeyMasked})` : item.keyName || "Unknown Key";
    case "clientIp": return item.clientIp || "Unknown IP";
    case "endpoint": return item.endpoint || "Unknown Endpoint";
    default: return item[keyField] || "Unknown";
  }
}

function groupDataByKey(data, keyField) {
  if (!Array.isArray(data)) return [];
  const groups = {};
  data.forEach((item) => {
    const gk = getGroupKey(item, keyField);
    if (!groups[gk]) {
      groups[gk] = {
        groupKey: gk,
        summary: { requests: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, cost: 0, inputCost: 0, cachedCost: 0, outputCost: 0, lastUsed: null, pending: 0 },
        items: [],
      };
    }
    const s = groups[gk].summary;
    s.requests += item.requests || 0;
    s.promptTokens += item.promptTokens || 0;
    s.completionTokens += item.completionTokens || 0;
    s.cachedTokens += item.cachedTokens || 0;
    s.totalTokens += item.totalTokens || 0;
    s.cost += item.cost || 0;
    s.inputCost += item.inputCost || 0;
    s.cachedCost += item.cachedCost || 0;
    s.outputCost += item.outputCost || 0;
    s.pending += item.pending || 0;
    if (item.lastUsed && (!s.lastUsed || new Date(item.lastUsed) > new Date(s.lastUsed))) {
      s.lastUsed = item.lastUsed;
    }
    groups[gk].items.push(item);
  });
  return Object.values(groups);
}

const MODEL_COLUMNS = [
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const ACCOUNT_COLUMNS = [
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "accountName", label: "Account" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const API_KEY_COLUMNS = [
  { field: "keyName", label: "API Key Name" },
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const CLIENT_COLUMNS = [
  { field: "clientIp", label: "Client IP" },
  { field: "keyName", label: "API Key" },
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
];

const ENDPOINT_COLUMNS = [
  { field: "endpoint", label: "Endpoint" },
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const TABLE_OPTIONS = [
  { value: "model", label: "Usage by Model" },
  { value: "account", label: "Usage by Account" },
  { value: "apiKey", label: "Usage by API Key" },
  { value: "client", label: "Usage by Client (IP)" },
  { value: "endpoint", label: "Usage by Endpoint" },
];

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "60d", label: "60D" },
  { value: "all", label: "All" },
];

export default function UsageStats({ period: periodProp, setPeriod: setPeriodProp, hidePeriodSelector = false, initialTableView = "model", keysOnly = false } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const sortBy = searchParams.get("sortBy") || "rawModel";
  const sortOrder = searchParams.get("sortOrder") || "asc";

  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [tableView, setTableView] = useState(initialTableView);
  const [viewMode, setViewMode] = useState("costs");
  const [modelFilter, setModelFilter] = useState("");
  const [clientFilter, setClientFilter] = useState("");
  const [providers, setProviders] = useState([]);
  const [periodLocal, setPeriodLocal] = useState("today");
  const isInitialLoad = useRef(true);
  const hasLoadedStats = useRef(false);
  const period = periodProp ?? periodLocal;
  const setPeriod = setPeriodProp ?? setPeriodLocal;

  // Fetch connected providers once, deduplicate by provider type
  // Always include noAuth free providers (e.g. opencode) regardless of connections
  useEffect(() => {
    Promise.all([
      fetch("/api/providers").then((r) => r.ok ? r.json() : null),
      fetch("/api/provider-nodes").then((r) => r.ok ? r.json() : null),
    ])
      .then(([d, nodesData]) => {
        // Build node name lookup for custom providers
        const nodeNameMap = {};
        for (const node of (nodesData?.nodes || [])) {
          nodeNameMap[node.id] = node.name;
        }
        const seen = new Set();
        const unique = (d?.connections || []).filter((c) => {
          if (c.isActive === false) return false;
          if (!isLLMProvider(c.provider)) return false;
          if (AI_PROVIDERS[c.provider]?.hidden) return false;
          if (seen.has(c.provider)) return false;
          seen.add(c.provider);
          return true;
        }).map((c) => ({
          ...c,
          nodeName: nodeNameMap[c.provider] || null,
        }));
        const noAuthProviders = Object.values(FREE_PROVIDERS)
          .filter((p) => p.noAuth && !p.hidden && !seen.has(p.id) && isLLMProvider(p.id))
          .map((p) => ({ provider: p.id, name: p.name }));
        setProviders([...unique, ...noAuthProviders]);
      })
      .catch(() => {});
  }, []);

  // Fetch filtered stats via REST when period changes
  useEffect(() => {
    // First load: show full spinner; subsequent: show subtle fetching indicator
    if (isInitialLoad.current) {
      isInitialLoad.current = false;
      setLoading(true);
    } else {
      setFetching(true);
    }

    fetch(`/api/usage/stats?period=${period}`)
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data) {
          hasLoadedStats.current = true;
          setStats((prev) => ({ ...prev, ...data }));
        }
      })
      .catch(() => {})
      .finally(() => {
        setLoading(false);
        setFetching(false);
      });
  }, [period]);

  // SSE connection - real-time updates for activeRequests + recentRequests only
  useEffect(() => {
    const es = new EventSource("/api/usage/stream");

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        // Always merge only real-time fields, never overwrite full stats from REST
        setStats((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            activeRequests: data.activeRequests,
            recentRequests: data.recentRequests,
            errorProvider: data.errorProvider,
            pending: data.pending,
          };
        });
        if (hasLoadedStats.current) setLoading(false);
      } catch (err) {
        console.error("[SSE CLIENT] parse error:", err);
      }
    };

    es.onerror = () => setLoading(false);

    return () => es.close();
  }, []);

  // Filter the aggregated buckets (client-side). KPIs and charts stay global;
  // the drill-down table narrows by model/key/client.
  const filteredStats = useMemo(() => {
    if (!stats) return null;
    const mf = modelFilter.trim().toLowerCase();
    const cf = clientFilter.trim().toLowerCase();
    if (!mf && !cf) return stats;
    const match = (v, k) => {
      const model = (v?.rawModel || k || "").toLowerCase();
      const key = (v?.keyName || v?.apiKeyMasked || "").toLowerCase();
      const client = (v?.clientIp || "").toLowerCase();
      return (!mf || model.includes(mf) || key.includes(mf)) && (!cf || client.includes(cf) || key.includes(cf));
    };
    const pick = (obj) => obj ? Object.fromEntries(Object.entries(obj).filter(([k, v]) => match(v, k))) : {};
    return { ...stats, byModel: pick(stats.byModel), byAccount: pick(stats.byAccount), byApiKey: pick(stats.byApiKey), byClient: pick(stats.byClient), byEndpoint: pick(stats.byEndpoint) };
  }, [stats, modelFilter, clientFilter]);

  const toggleSort = useCallback((tableType, field) => {
    const params = new URLSearchParams(searchParams.toString());
    if (params.get("sortBy") === field) {
      params.set("sortOrder", params.get("sortOrder") === "asc" ? "desc" : "asc");
    } else {
      params.set("sortBy", field);
      params.set("sortOrder", "asc");
    }
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [searchParams, router]);

  // Compute active table data
  const activeTableConfig = useMemo(() => {
    if (!filteredStats) return null;
    const s = filteredStats;
    switch (tableView) {
      case "model": {
        const pendingMap = s.pending?.byModel || {};
        return {
          columns: MODEL_COLUMNS,
          groupedData: groupDataByKey(sortData(s.byModel, pendingMap, sortBy, sortOrder), "rawModel"),
          storageKey: "usage-stats:expanded-models",
          emptyMessage: "No usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className={`px-6 py-3 font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${item.pending > 0 ? "text-foreground" : ""}`}>{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant={item.pending > 0 ? "primary" : "neutral"} size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "account": {
        const pendingMap = {};
        if (s?.pending?.byAccount) {
          Object.entries(s.byAccount || {}).forEach(([accountKey, data]) => {
            const connPending = s.pending.byAccount[data.connectionId];
            if (connPending) {
              const modelKey = data.provider ? `${data.rawModel} (${data.provider})` : data.rawModel;
              pendingMap[accountKey] = connPending[modelKey] || 0;
            }
          });
        }
        return {
          columns: ACCOUNT_COLUMNS,
          groupedData: groupDataByKey(sortData(s.byAccount, pendingMap, sortBy, sortOrder), "accountName"),
          storageKey: "usage-stats:expanded-accounts",
          emptyMessage: "No account-specific usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className={`px-6 py-3 font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${item.pending > 0 ? "text-foreground" : ""}`}>{item.accountName || `Account ${item.connectionId?.slice(0, 8)}...`}</td>
              <td className={`px-6 py-3 font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${item.pending > 0 ? "text-foreground" : ""}`}>{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant={item.pending > 0 ? "primary" : "neutral"} size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "apiKey": {
        return {
          columns: API_KEY_COLUMNS,
          groupedData: groupDataByKey(sortData(s.byApiKey, {}, sortBy, sortOrder), "keyName"),
          storageKey: "usage-stats:expanded-apikeys",
          emptyMessage: "No API key usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className="px-6 py-3 font-medium font-mono text-xs">{item.apiKeyMasked || item.keyName}</td>
              <td className="px-6 py-3">{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant="neutral" size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "client": {
        return {
          columns: CLIENT_COLUMNS,
          groupedData: groupDataByKey(sortData(s.byClient, {}, sortBy, sortOrder), "clientIp"),
          storageKey: "usage-stats:expanded-clients",
          emptyMessage: "No client IP usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className="px-6 py-3 font-medium font-mono text-xs">{item.clientIp || "no-ip"}</td>
              <td className="px-6 py-3">{item.keyName || "Local"}{item.apiKeyMasked ? ` (${item.apiKeyMasked})` : ""}</td>
              <td className="px-6 py-3">{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant="neutral" size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
            </>
          ),
        };
      }
      case "endpoint":
      default: {
        return {
          columns: ENDPOINT_COLUMNS,
          groupedData: groupDataByKey(sortData(s.byEndpoint, {}, sortBy, sortOrder), "endpoint"),
          storageKey: "usage-stats:expanded-endpoints",
          emptyMessage: "No endpoint usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-muted">-</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className="px-6 py-3 font-medium font-mono text-sm">{item.endpoint}</td>
              <td className="px-6 py-3">{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant="neutral" size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
    }
  }, [filteredStats, tableView, sortBy, sortOrder]);

  if (!stats && !loading) return <div className="text-muted">Failed to load usage statistics.</div>;

  const spinner = (
    <div className="flex items-center justify-center py-12 text-muted">
      <Spinner size="xl" />
    </div>
  );

  const section = (title, hint) => (
    <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
      <h2 className="!mt-0 !mb-1">{title}</h2>
      {hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </div>
  );

  const filterBar = (
    <div className="flex flex-col gap-2 rounded-none border border-w-10 bg-w-5/40 p-3 sm:flex-row sm:items-center">
      <input
        value={modelFilter}
        onChange={(e) => setModelFilter(e.target.value)}
        placeholder="Filter model or key…"
        aria-label="Filter by model or key"
        className="h-9 min-w-0 flex-1 rounded-none border border-w-10 bg-surface px-3 text-sm text-foreground placeholder:text-muted focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
      />
      <input
        value={clientFilter}
        onChange={(e) => setClientFilter(e.target.value)}
        placeholder="Client IP"
        aria-label="Filter by client IP"
        className="h-9 w-full rounded-none border border-w-10 bg-surface px-3 text-sm text-foreground placeholder:text-muted focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 sm:w-52"
      />
      {(modelFilter || clientFilter) ? (
        <button
          type="button"
          onClick={() => { setModelFilter(""); setClientFilter(""); }}
          className="h-9 shrink-0 rounded-none px-3 text-sm font-medium text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground"
        >
          Clear
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* Period selector (hidden when controlled by parent) */}
      {!hidePeriodSelector && (
        <div className="flex w-full items-center gap-2 sm:w-auto sm:self-end">
          <div className="grid flex-1 grid-cols-6 items-center gap-1 rounded-none border border-w-10 bg-w-5 p-1 sm:flex sm:flex-none">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                onClick={() => setPeriod(p.value)}
                disabled={fetching}
                className={`rounded-none px-3 py-1 text-sm font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${period === p.value ? "bg-accent text-accent-foreground" : "text-muted hover:bg-w-5 hover:text-foreground"}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {fetching && (
            <Spinner className="text-muted" />
          )}
        </div>
      )}

      {!keysOnly && filterBar}

      {keysOnly ? (
        loading ? spinner : <ApiKeyUsageCards byApiKey={stats?.byApiKey || {}} />
      ) : (
        <>
          {section("Overview", "Totals for the selected period")}
          {loading ? spinner : <OverviewCards stats={stats} />}
          {section("Traffic", "Requests and tokens over time")}
          {loading ? spinner : <UsageChart period={period} />}
          {!loading && (stats.byProvider || stats.byModel) && (
            <>
              {section("Breakdown", "Where the traffic goes")}
              <div className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2">
                <ProviderBarChart byProvider={stats.byProvider} />
                <TopModelsChart byModel={stats.byModel} />
              </div>
            </>
          )}
          {section("Recent", "Newest completed requests")}
          {loading ? spinner : <RecentRequests requests={stats.recentRequests || []} />}
          {loading ? null : (
            <RoutingMapSection
              providers={providers}
              activeRequests={stats.activeRequests || []}
              lastProvider={[
                displayProviderForRequest(stats.recentRequests?.[0] || {}),
                stats.recentRequests?.[0]?.provider,
                CLIENT_TOOL_TO_PROVIDER[stats.recentRequests?.[0]?.clientTool],
              ].filter(Boolean).join(",")}
              errorProvider={stats.errorProvider || ""}
            />
          )}
        </>
      )}

      {!keysOnly && section("Usage", "Drill down by model, account, API key, client, or endpoint")}

      {/* Table with dropdown selector */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {!keysOnly && (
          <Select
            aria-label="Usage table view"
            value={tableView}
            onChange={(e) => setTableView(e.target.value)}
            options={TABLE_OPTIONS}
            className="w-full sm:w-56"
          />
          )}
          {keysOnly && (
            <h2 className="text-sm font-semibold text-foreground">Usage by API Key</h2>
          )}
          <div className="grid grid-cols-2 items-center gap-1 rounded-none border border-w-10 bg-w-5 p-1 sm:flex">
            <button
              onClick={() => setViewMode("costs")}
              className={`px-3 py-1 rounded-none text-sm font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${viewMode === "costs" ? "bg-accent text-accent-foreground" : "text-muted hover:text-foreground hover:bg-w-5"}`}
            >
              Costs
            </button>
            <button
              onClick={() => setViewMode("tokens")}
              className={`px-3 py-1 rounded-none text-sm font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${viewMode === "tokens" ? "bg-accent text-accent-foreground" : "text-muted hover:text-foreground hover:bg-w-5"}`}
            >
              Tokens
            </button>
          </div>
        </div>
        {loading ? spinner : activeTableConfig && (
          <UsageTable
            title=""
            columns={activeTableConfig.columns}
            groupedData={activeTableConfig.groupedData}
            tableType={tableView}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onToggleSort={toggleSort}
            viewMode={viewMode}
            storageKey={activeTableConfig.storageKey}
            renderSummaryCells={activeTableConfig.renderSummaryCells}
            renderDetailCells={activeTableConfig.renderDetailCells}
            emptyMessage={activeTableConfig.emptyMessage}
          />
        )}
      </div>
    </div>
  );
}
