"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import ProviderIcon from "@/shared/components/ProviderIcon";
import Badge from "@/shared/components/Badge";
import QuotaTable from "./QuotaTable";
import ClaudeLimitsPanel from "./ClaudeLimitsPanel";
import { clearsLabel, isGrantUsable } from "./claudeResets";
import Toggle from "@/shared/components/Toggle";
import Tooltip from "@/shared/components/Tooltip";
import {
  parseQuotaData,
  calculatePercentage,
  filterQuotasByVisibility,
  getHiddenQuotaRows,
  getQuotaVisibilityKey,
  getConnectionLabel,
  getConnectionQuotaRemaining,
  sortVisibleConnections,
  buildLoadingState,
  filterQuotaStateByConnections,
  getConnectionsEmptyMessage,
  getPageSizeLabel,
  getConnectionsPaginationSummary,
  getSafePagination,
  getSafeTotals,
  shouldResetPage,
  getPaginationPageValue,
  getProviderOptions,
  reconcileConnectionsPage,
  getQuotaCache,
  setQuotaCache,
  QUOTA_CACHE_KEY,
  REFRESH_INTERVAL_MS,
  CLAUDE_REFRESH_INTERVAL_MS,
  CURSOR_REFRESH_INTERVAL_MS,
  DEPLETED_QUOTA_THRESHOLD,
  AUTO_REFRESH_STORAGE_KEY,
  CONNECTIONS_PAGE_SIZE,
  ACCOUNT_PAGE_SIZE_OPTIONS,
  ACCOUNT_PAGE_SIZE_MAX,
  ACCOUNT_FILTER_OPTIONS,
  getAccountHeadline,
  formatResetWhen,
  getEarliestResetTime,
} from "./utils";
import Card from "@/shared/components/Card";
import { Button, ConfirmModal, EmptyState, Modal, Select, Skeleton, Spinner } from "@/shared/components/ui";
import { useNotificationStore } from "@/store/notificationStore";
import { USAGE_SUPPORTED_PROVIDERS, AI_PROVIDERS } from "@/shared/constants/providers";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import lazyDialog from "@/shared/components/lazyDialog";
import RowMenu from "@/shared/components/RowMenu";
import ScheduleBadge from "@/shared/components/ScheduleBadge";

const EditConnectionModal = lazyDialog(() => import("@/shared/components/EditConnectionModal"));
const AccountScheduleModal = lazyDialog(() => import("@/shared/components/AccountScheduleModal"));
const AutoPingScheduleModal = lazyDialog(() => import("@/app/(dashboard)/dashboard/providers/[id]/AutoPingScheduleModal"));

// Maps the stored providerSpecificData.authMethod to a human label for Kiro.
// Values come from the Kiro connect flows: builder-id/idc (device code),
// google/github (social), imported (refresh-token paste), api_key (headless).
const KIRO_METHOD_LABELS = {
  "builder-id": "AWS Builder ID",
  idc: "IAM Identity Center",
  google: "Google",
  github: "GitHub",
  imported: "Imported Token",
  api_key: "API Key",
};

const AUTO_PING_SETTINGS_KEYS = {
  claude: "claudeAutoPing",
  codex: "codexAutoPing",
};

const AUTO_PING_TOOLTIPS = {
  claude: "When your 5h quota runs out, auto-sends a request the moment it resets so a new window starts right away.",
  codex: "Auto-starts the next 5h Codex window after reset by sending a tiny request. Consumes a small amount of quota.",
};

function kiroMethodLabel(conn) {
  const m = conn.providerSpecificData?.authMethod;
  if (m && KIRO_METHOD_LABELS[m]) return KIRO_METHOD_LABELS[m];
  return conn.authType === "api_key" ? "API Key" : "OAuth";
}

function getConnectionSecondaryLabel(connection) {
  if (connection.name?.trim() && connection.email?.trim() && connection.name.trim() !== connection.email.trim()) {
    return connection.email.trim();
  }

  if (connection.name?.trim() && connection.displayName?.trim() && connection.name.trim() !== connection.displayName.trim()) {
    return connection.displayName.trim();
  }

  return null;
}

// Region is stored for builder-id/idc/api_key flows; social and imported flows
// omit it, so fall back to the region segment of the profileArn
// (arn:aws:codewhisperer:<region>:...).
function kiroRegion(conn) {
  const r = conn.providerSpecificData?.region;
  if (r) return r;
  const arn = conn.providerSpecificData?.profileArn;
  const seg = typeof arn === "string" ? arn.split(":")[3] : "";
  return seg || "";
}

function getCodexResetCreditCount(quota) {
  const value = quota?.raw?.resetCredits?.availableCount;
  const count = typeof value === "number" ? value : Number(value);
  return Number.isFinite(count) ? Math.max(0, count) : 0;
}

function claudeGrantStatus(grant) {
  if (grant.resetsLeft <= 0) return "used";
  if (grant.paused) return "paused";
  if (grant.endsAt && new Date(grant.endsAt).getTime() <= Date.now()) return "expired";
  if (grant.usableNow) return "usable now";
  if (grant.startsAt && new Date(grant.startsAt).getTime() > Date.now()) return "not started";
  return grant.useRequiresLimit ? "at limit only" : "unavailable";
}

function providerLabel(providerId, nodeNames = null) {
  return nodeNames?.[providerId] || AI_PROVIDERS[providerId]?.name || providerId;
}

function formatCreditDate(value) {
  if (!value) return "N/A";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "N/A";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatTimeRemaining(value) {
  if (!value) return "N/A";
  const diffMs = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(diffMs)) return "N/A";
  if (diffMs <= 0) return "Expired";
  const totalHours = Math.ceil(diffMs / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return days > 0 ? `${days}d ${hours}h` : `${hours}h`;
}

function CollapsibleGroup({ title, count, open, onToggle, children }) {
  return (
    <section className="border border-w-10 bg-surface">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-[background-color,color] duration-150 ease-terminal hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        <span className="material-symbols-outlined text-[18px] text-icon" aria-hidden="true">{open ? "expand_more" : "chevron_right"}</span>
        <span className="text-[13px] font-medium text-foreground">{title}</span>
        <span className="font-mono text-[11px] text-muted">{count}</span>
      </button>
      {open && <div className="border-t border-w-8">{children}</div>}
    </section>
  );
}

export default function ProviderLimits() {
  const notify = useNotificationStore();
  const [deleteConfirmId, setDeleteConfirmId] = useState(null);
  const { copied, copy } = useCopyToClipboard();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [connections, setConnections] = useState([]);
  const [quotaData, setQuotaData] = useState({});
  const [loading, setLoading] = useState({});
  const [errors, setErrors] = useState({});
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [autoPingConfigs, setAutoPingConfigs] = useState({ claude: {}, codex: {} });
  const [scheduleConnection, setScheduleConnection] = useState(null);
  const [hoursConnection, setHoursConnection] = useState(null);
  const [bulkConfirm, setBulkConfirm] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [hasHydratedAutoRefresh, setHasHydratedAutoRefresh] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [countdown, setCountdown] = useState(60);
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [deletingId, setDeletingId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);
  const [resettingLimitId, setResettingLimitId] = useState(null);
  const [resetConfirmState, setResetConfirmState] = useState(null);
  const [resetCreditsState, setResetCreditsState] = useState(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedConnection, setSelectedConnection] = useState(null);
  const [nodeNames, setNodeNames] = useState({});
  const [proxyPools, setProxyPools] = useState([]);
  // Initialize providerFilter from URL ?provider= param so the page
  // can be bookmarked / deep-linked to a specific provider (#4217).
  const [providerFilter, _setProviderFilter] = useState(
    () => searchParams?.get("provider") || "all"
  );
  const [collapsedGroups, setCollapsedGroups] = useState({ off: true, nodata: true });
  // Wrapper: keeps URL in sync with the selected provider so the view can be
  // bookmarked. Replaces the URL without adding to browser history.
  const setProviderFilter = useCallback((value) => {
    _setProviderFilter(value);
    try {
      const params = new URLSearchParams(searchParams?.toString() || "");
      if (value === "all") {
        params.delete("provider");
      } else {
        params.set("provider", value);
      }
      const newUrl = params.toString() ? `${pathname}?${params.toString()}` : pathname;
      router.replace(newUrl, { scroll: false });
    } catch { /* non-fatal: URL sync is best-effort */ }
  }, [pathname, router, searchParams]);
  const [providerOptions, setProviderOptions] = useState([]);
  const [accountFilter, setAccountFilter] = useState("all");
  const [quotaSortMode, setQuotaSortMode] = useState("default");
  const [quotaVisibility, setQuotaVisibility] = useState({});
  const [expiringFirst, setExpiringFirst] = useState(false);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [bulkToggling, setBulkToggling] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(CONNECTIONS_PAGE_SIZE);
  const [customPageSizeInput, setCustomPageSizeInput] = useState(
    String(CONNECTIONS_PAGE_SIZE),
  );
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: CONNECTIONS_PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [totals, setTotals] = useState({
    eligibleConnections: 0,
    providerFilteredConnections: 0,
  });

  const intervalRef = useRef(null);
  const countdownRef = useRef(null);
  const tickCountRef = useRef(0);

  const fetchConnections = useCallback(
    async (targetPage = page) => {
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(pageSize),
          accountStatus: accountFilter,
          sort: "priority",
        });

        if (providerFilter !== "all") {
          params.set("provider", providerFilter);
        }

        const response = await fetch(
          `/api/providers/client?${params.toString()}`,
        );
        if (!response.ok) throw new Error("Failed to fetch connections");

        const data = await response.json();
        const connectionList = data.connections || [];
        const nextPagination = getSafePagination(data.pagination, pageSize);
        const nextTotals = getSafeTotals(data.totals, connectionList.length);

        setConnections(connectionList);
        setProviderOptions(getProviderOptions(data.providerOptions));
        setPagination(nextPagination);
        setTotals(nextTotals);
        setPage(getPaginationPageValue(data.pagination, targetPage));
        return connectionList;
      } catch (error) {
        console.error("Error fetching connections:", error);
        setConnections([]);
        setProviderOptions([]);
        setPagination({ page: 1, pageSize, total: 0, totalPages: 1 });
        setTotals({ eligibleConnections: 0, providerFilteredConnections: 0 });
        return [];
      }
    },
    [accountFilter, expiringFirst, page, pageSize, providerFilter],
  );

  // Fetch quota for a specific connection
  const fetchQuota = useCallback(async (connectionId, provider, { force = false } = {}) => {
    setLoading((prev) => ({ ...prev, [connectionId]: true }));
    setErrors((prev) => ({ ...prev, [connectionId]: null }));

    try {
      const url = `/api/usage/${connectionId}${force ? "?force=1" : ""}`;
      const response = await fetch(url);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMsg = errorData.error || response.statusText;

        // Handle different error types gracefully
        if (response.status === 404) {
          return;
        }

        if (response.status === 401) {
          const quotaEntry = {
            quotas: [],
            message: errorMsg,
          };
          setQuotaData((prev) => ({
            ...prev,
            [connectionId]: quotaEntry,
          }));
          setQuotaCache(connectionId, quotaEntry);
          return;
        }

        throw new Error(`HTTP ${response.status}: ${errorMsg}`);
      }

      const data = await response.json();

      // Parse quota data using provider-specific parser
      const parsedQuotas = parseQuotaData(provider, data);

      const quotaEntry = {
        quotas: parsedQuotas,
        plan: data.plan || null,
        message: data.message || null,
        raw: data,
      };

      setQuotaData((prev) => ({
        ...prev,
        [connectionId]: quotaEntry,
      }));
      setQuotaCache(connectionId, quotaEntry);
    } catch (error) {
      console.error(
        `[ProviderLimits] Error fetching quota for ${provider} (${connectionId}):`,
        error,
      );
      setErrors((prev) => ({
        ...prev,
        [connectionId]: error.message || "Failed to fetch quota",
      }));
    } finally {
      setLoading((prev) => ({ ...prev, [connectionId]: false }));
    }
  }, []);

  // Refresh quota for a specific provider
  const refreshProvider = useCallback(
    async (connectionId, provider) => {
      await fetchQuota(connectionId, provider, { force: true });
      setLastUpdated(new Date());
    },
    [fetchQuota],
  );

  const handleResetCodexLimit = useCallback(
    async (connectionId, provider, grantId = null) => {
      if ((provider !== "codex" && provider !== "claude") || resettingLimitId) return;
      if (provider === "claude" && !grantId) {
        setErrors((prev) => ({ ...prev, [connectionId]: "Choose which reset to use" }));
        return;
      }

      setResettingLimitId(connectionId);
      setErrors((prev) => ({ ...prev, [connectionId]: null }));

      try {
        const response = provider === "claude"
          ? await fetch(`/api/usage/${connectionId}/claude-reset`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ grantId }),
          })
          : await fetch(`/api/usage/${connectionId}/codex-reset-credits`, { method: "POST" });
        const result = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(result.message || result.error || result.code || "Failed to reset limit");
        }

        await fetchQuota(connectionId, provider, { force: true });
        setLastUpdated(new Date());
      } catch (error) {
        setErrors((prev) => ({ ...prev, [connectionId]: error.message || "Failed to reset limit" }));
      } finally {
        setResettingLimitId(null);
      }
    },
    [fetchQuota, resettingLimitId],
  );

  // Claude grants already arrive with the usage read; no extra fetch
  const handleViewClaudeResets = useCallback((connection, resetCredits) => {
    setResetCreditsState({ connection, loading: false, error: null, data: { kind: "claude", ...resetCredits } });
  }, []);

  const handleViewCodexResetCredits = useCallback(async (connection) => {
    setResetCreditsState({ connection, loading: true, error: null, data: null });
    try {
      const response = await fetch(`/api/usage/${connection.id}/codex-reset-credits`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || result.message || "Failed to load Codex reset credits");
      }
      const credits = Array.isArray(result.credits) ? [...result.credits] : [];
      credits.sort((a, b) => {
        const aTime = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.POSITIVE_INFINITY;
        const bTime = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.POSITIVE_INFINITY;
        return aTime - bTime;
      });
      setResetCreditsState({ connection, loading: false, error: null, data: { ...result, credits } });
    } catch (error) {
      setResetCreditsState({ connection, loading: false, error: error.message || "Failed to load Codex reset credits", data: null });
    }
  }, []);

  const handleDeleteConnection = useCallback(
    async (id) => {
      setDeleteConfirmId(null);
      setDeletingId(id);
      try {
        const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
        if (res.ok) {
          setQuotaData((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          setLoading((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          setErrors((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });

          if (typeof window !== "undefined") {
            try {
              const cache = getQuotaCache();
              if (cache[id]) {
                delete cache[id];
                window.localStorage.setItem(
                  QUOTA_CACHE_KEY,
                  JSON.stringify(cache),
                );
              }
            } catch (e) {
              console.error("Error deleting cache entry:", e);
            }
          }

          await reconcileConnectionsPage(fetchConnections, page);
          notify.success("Connection deleted.");
        } else {
          notify.error("Failed to delete connection.");
        }
      } catch (error) {
        console.error("Error deleting connection:", error);
        notify.error("Failed to delete connection.");
      } finally {
        setDeletingId(null);
      }
    },
    [fetchConnections, page, notify],
  );

  const handleToggleConnectionActive = useCallback(
    async (id, isActive) => {
      setTogglingId(id);
      try {
        const res = await fetch(`/api/providers/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive }),
        });
        if (res.ok) {
          setQuotaData((prev) => {
            const next = { ...prev };
            return next;
          });
          await reconcileConnectionsPage(fetchConnections, page);
        }
      } catch (error) {
        console.error("Error updating connection status:", error);
        notify.error("Failed to update connection.");
      } finally {
        setTogglingId(null);
      }
    },
    [fetchConnections, page, notify],
  );

  const handleUpdateConnection = useCallback(
    async (formData) => {
      if (!selectedConnection?.id) return;
      const connectionId = selectedConnection.id;
      const provider = selectedConnection.provider;
      try {
        const res = await fetch(`/api/providers/${connectionId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(formData),
        });
        if (res.ok) {
          await fetchConnections();
          setShowEditModal(false);
          setSelectedConnection(null);
          if (USAGE_SUPPORTED_PROVIDERS.includes(provider) || provider.startsWith("openai-compatible-")) {
            await fetchQuota(connectionId, provider);
          }
        }
        notify.success("Connection saved.");
      } catch (error) {
        console.error("Error saving connection:", error);
        notify.error("Failed to save connection.");
      }
    },
    [selectedConnection, fetchConnections, fetchQuota, notify],
  );

  useEffect(() => {
    let cancelled = false;
    fetch("/api/proxy-pools?isActive=true", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data?.proxyPools) {
          setProxyPools(data.proxyPools);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshAll = useCallback(async (force = false) => {
    if (refreshingAll) return;

    setRefreshingAll(true);
    setCountdown(60);

    // Throttle Claude: poll its quota every Nth auto-tick (manual force bypasses)
    const tick = (tickCountRef.current += 1);
    const claudeEvery = Math.round(CLAUDE_REFRESH_INTERVAL_MS / REFRESH_INTERVAL_MS);
    const cursorEvery = Math.round(CURSOR_REFRESH_INTERVAL_MS / REFRESH_INTERVAL_MS);
    const shouldFetch = (conn) => {
      if (force) return true;
      if (conn.provider === "claude") return tick % claudeEvery === 0;
      if (conn.provider === "cursor") return tick % cursorEvery === 0;
      return true;
    };

    try {
      const visibleConnections = await fetchConnections(page);

      setLoading(buildLoadingState(visibleConnections));
      setErrors((prev) =>
        filterQuotaStateByConnections(prev, visibleConnections),
      );
      setQuotaData((prev) =>
        filterQuotaStateByConnections(prev, visibleConnections),
      );

      await Promise.all(
        visibleConnections
          .filter(shouldFetch)
          .map((conn) => fetchQuota(conn.id, conn.provider)),
      );

      setLastUpdated(new Date());
    } catch (error) {
      console.error("Error refreshing all providers:", error);
    } finally {
      setRefreshingAll(false);
    }
  }, [refreshingAll, fetchConnections, fetchQuota, page]);

  useEffect(() => {
    const initializeData = async () => {
      setConnectionsLoading(true);
      const visibleConnections = await fetchConnections(page);
      setConnectionsLoading(false);

      // Always fetch fresh quota on mount, no cache display
      setLoading(buildLoadingState(visibleConnections));
      setErrors((prev) =>
        filterQuotaStateByConnections(prev, visibleConnections),
      );
      setQuotaData((prev) =>
        filterQuotaStateByConnections(prev, visibleConnections),
      );

      await Promise.all(
        visibleConnections.map((conn) => fetchQuota(conn.id, conn.provider)),
      );
      setLastUpdated(new Date());
    };

    initializeData();
  }, [fetchConnections, fetchQuota, page]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = window.localStorage.getItem(AUTO_REFRESH_STORAGE_KEY);
    setAutoRefresh(stored === "true");
    setHasHydratedAutoRefresh(true);
  }, []);

  // Persist auto-refresh preference
  useEffect(() => {
    if (typeof window === "undefined" || !hasHydratedAutoRefresh) return;
    window.localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, String(autoRefresh));
  }, [autoRefresh, hasHydratedAutoRefresh]);

  // Load auto-ping per-connection configs
  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : {}))
      .then((s) => {
        setAutoPingConfigs({
          claude: s?.claudeAutoPing || {},
          codex: s?.codexAutoPing || {},
        });
        setQuotaVisibility(s?.quotaVisibility || {});
      })
      .catch(() => {});
  }, []);

  // Compatible provider nodes: show their display name instead of the node id.
  useEffect(() => {
    fetch("/api/provider-nodes", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!Array.isArray(data?.nodes)) return;
        const map = {};
        for (const node of data.nodes) if (node?.id && node?.name) map[node.id] = node.name;
        setNodeNames(map);
      })
      .catch(() => {});
  }, []);

  const handleSaveAutoPing = useCallback(async (connectionId, provider, { reactive, schedule }) => {
    const settingsKey = AUTO_PING_SETTINGS_KEYS[provider];
    if (!settingsKey) return;

    const previous = autoPingConfigs;
    const prevCfg = autoPingConfigs[provider] || {};
    const nextProviderCfg = {
      ...prevCfg,
      connections: { ...(prevCfg.connections || {}), [connectionId]: reactive },
      schedules: { ...(prevCfg.schedules || {}), [connectionId]: schedule },
    };
    const nextConfigs = { ...autoPingConfigs, [provider]: nextProviderCfg };
    setAutoPingConfigs(nextConfigs);

    try {
      const r = await fetch("/api/settings", { cache: "no-store" });
      const s = r.ok ? await r.json() : {};
      const fullCfg = {
        ...(s[settingsKey] || {}),
        connections: nextProviderCfg.connections,
        schedules: nextProviderCfg.schedules,
      };
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [settingsKey]: fullCfg }),
      });
    } catch {
      setAutoPingConfigs(previous);
    }
  }, [autoPingConfigs]);

  const updateQuotaVisibility = useCallback(async (nextVisibility, previousVisibility) => {
    setQuotaVisibility(nextVisibility);
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quotaVisibility: nextVisibility }),
      });
      if (!response.ok) throw new Error("Failed to update quota visibility");
    } catch (error) {
      console.error("Error updating quota visibility:", error);
      setQuotaVisibility(previousVisibility);
    }
  }, []);

  const handleHideQuota = useCallback((provider, quota) => {
    const key = getQuotaVisibilityKey(quota);
    if (!provider || !key) return;

    const previous = quotaVisibility;
    const providerVisibility = previous[provider] || {};
    const hidden = new Set(providerVisibility.hidden || []);
    hidden.add(key);
    if (provider === "antigravity") {
      if (key === "gemini") {
        for (const k of hidden) {
          if (k.startsWith("gemini-") && !k.includes("image")) hidden.delete(k);
        }
      } else if (key === "claude") {
        for (const k of hidden) {
          if (k.startsWith("claude-")) hidden.delete(k);
        }
      }
    }
    const next = {
      ...previous,
      [provider]: {
        ...providerVisibility,
        hidden: [...hidden],
      },
    };
    updateQuotaVisibility(next, previous);
  }, [quotaVisibility, updateQuotaVisibility]);

  const handleShowQuota = useCallback((provider, quota) => {
    const key = getQuotaVisibilityKey(quota);
    if (!provider || !key) return;

    const previous = quotaVisibility;
    const providerVisibility = previous[provider] || {};
    const hidden = new Set(providerVisibility.hidden || []);
    hidden.delete(key);
    if (provider === "antigravity") {
      if (key === "gemini") {
        for (const k of hidden) {
          if (k.startsWith("gemini-") && !k.includes("image")) hidden.delete(k);
        }
      } else if (key === "claude") {
        for (const k of hidden) {
          if (k.startsWith("claude-")) hidden.delete(k);
        }
      }
    }
    const next = {
      ...previous,
      [provider]: {
        ...providerVisibility,
        hidden: [...hidden],
      },
    };
    updateQuotaVisibility(next, previous);
  }, [quotaVisibility, updateQuotaVisibility]);

  // Auto-refresh interval
  useEffect(() => {
    if (!hasHydratedAutoRefresh || !autoRefresh) {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      if (countdownRef.current) {
        clearInterval(countdownRef.current);
        countdownRef.current = null;
      }
      return;
    }

    // Main refresh interval
    intervalRef.current = setInterval(() => {
      refreshAll();
    }, REFRESH_INTERVAL_MS);

    // Countdown interval
    countdownRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) return 60;
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  }, [autoRefresh, refreshAll, hasHydratedAutoRefresh]);

  // Pause auto-refresh when tab is hidden (Page Visibility API)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
        if (countdownRef.current) {
          clearInterval(countdownRef.current);
          countdownRef.current = null;
        }
      } else if (autoRefresh && hasHydratedAutoRefresh) {
        // Resume auto-refresh when tab becomes visible
        intervalRef.current = setInterval(() => refreshAll(), REFRESH_INTERVAL_MS);
        countdownRef.current = setInterval(() => {
          setCountdown((prev) => (prev <= 1 ? 60 : prev - 1));
        }, 1000);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [autoRefresh, refreshAll, hasHydratedAutoRefresh]);

  const sortedConnections = useMemo(
    () =>
      sortVisibleConnections(
        connections,
        quotaData,
        expiringFirst,
        providerFilter,
        quotaSortMode,
      ).sort((a, b) => Number(a.isActive === false) - Number(b.isActive === false)),
    [connections, quotaData, expiringFirst, providerFilter, quotaSortMode],
  );

  // Connection is depleted when any quota entry hit the threshold
  const isConnectionDepleted = (conn) => {
    const quotas = quotaData[conn.id]?.quotas;
    if (!quotas?.length) return false;
    return quotas.some((q) => {
      if (!q.total || q.total <= 0) return false;
      return calculatePercentage(q.used, q.total) <= DEPLETED_QUOTA_THRESHOLD;
    });
  };

  const bulkSetActive = useCallback(
    async (targetIds, isActive) => {
      if (!targetIds.length || bulkToggling) return;
      setBulkToggling(true);
      try {
        await Promise.all(
          targetIds.map((id) =>
            fetch(`/api/providers/${id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ isActive }),
            }),
          ),
        );
        await reconcileConnectionsPage(fetchConnections, page);
      } catch (error) {
        console.error("Error bulk toggling connections:", error);
      } finally {
        setBulkToggling(false);
      }
    },
    [bulkToggling, fetchConnections, page],
  );

  const depletedIds = sortedConnections.filter((c) => (c.isActive ?? true) && isConnectionDepleted(c)).map((c) => c.id);
  const availableIds = sortedConnections
    .filter((c) => !(c.isActive ?? true) && quotaData[c.id]?.quotas?.length > 0 && !isConnectionDepleted(c))
    .map((c) => c.id);

  const selectedProviderLabel =
    providerFilter === "all" ? "All providers" : providerLabel(providerFilter, nodeNames);
  const hasEligibleConnections = totals.eligibleConnections > 0;
  const hasVisibleConnections = sortedConnections.length > 0;
  const emptyState = getConnectionsEmptyMessage(
    totals,
    providerFilter,
    accountFilter,
  );
  const connectionsPageSummary = getConnectionsPaginationSummary(pagination);
  const isCustomPageSize = !ACCOUNT_PAGE_SIZE_OPTIONS.includes(pageSize);
  const pageSizeLabel = getPageSizeLabel(pageSize, isCustomPageSize);

  if (!connectionsLoading && !hasEligibleConnections) {
    return (
      <EmptyState
        icon="cloud_off"
        title="No providers connected"
        description="Connect to providers with OAuth to track your API quota limits and usage."
        actionLabel="Open providers"
        onAction={() => router.push("/dashboard/providers")}
      />
    );
  }

  if (!connectionsLoading && !hasVisibleConnections) {
    return (
      <EmptyState
        icon={emptyState.icon}
        title={emptyState.title}
        description={emptyState.description}
      />
    );
  }

  const remainingOf = (conn) => {
    const headline = getAccountHeadline(conn.provider, quotaData[conn.id]);
    if (!headline) return null;
    return headline.unlimited ? 100 : headline.percentLeft;
  };

  const activeWithData = [];
  const inactiveConnections = [];
  const noDataConnections = [];

  for (const conn of sortedConnections) {
    if (conn.isActive === false) {
      inactiveConnections.push(conn);
      continue;
    }
    const quota = quotaData[conn.id];
    const isLoading = Boolean(loading[conn.id]);
    const error = errors[conn.id];
    const rawQuotas = (quota?.quotas || []).filter((row) => !(row.name === "error" && row.message));
    const claudeLimits = conn.provider === "claude" && quota?.raw?.limits?.length;
    const missing = error || (quota?.message && !rawQuotas.length) || (!claudeLimits && rawQuotas.length === 0);
    if (!isLoading && missing) {
      noDataConnections.push(conn);
      continue;
    }
    activeWithData.push(conn);
  }

  activeWithData.sort((a, b) => {
    const loadingDiff = Number(Boolean(loading[a.id])) - Number(Boolean(loading[b.id]));
    if (loadingDiff !== 0) return loadingDiff;
    if (expiringFirst) {
      const resetDiff = getEarliestResetTime(quotaData[a.id]) - getEarliestResetTime(quotaData[b.id]);
      if (resetDiff !== 0) return resetDiff;
    }
    const remainingA = remainingOf(a);
    const remainingB = remainingOf(b);
    if (remainingA === remainingB) return 0;
    if (remainingA === null) return 1;
    if (remainingB === null) return -1;
    return remainingA - remainingB;
  });

  const toggleGroup = (key) => setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));

  const renderHeadline = (conn, quota, isLoading, error, isInactive) => {
    if (isLoading) return <Skeleton className="h-5 w-56 max-w-full" />;
    const headline = getAccountHeadline(conn.provider, quota);
    if (!headline) {
      const text = isInactive ? "Account is switched off" : error || quota?.message ? "Could not load usage" : "No quota data";
      return (
        <div className="flex min-w-0 items-center justify-between gap-3">
          <p className="min-w-0 truncate text-[13px] text-muted" title={error || quota?.message || undefined}>{text}</p>
          {!isInactive && (error || quota?.message) ? (
            <Button size="xs" variant="secondary" onClick={() => refreshProvider(conn.id, conn.provider)}>Retry</Button>
          ) : null}
        </div>
      );
    }
    if (headline.agents) {
      return <p className="min-w-0 text-[15px] leading-6 text-foreground"><span className="font-semibold tabular-nums">{headline.agents.running} of {headline.agents.max}</span> agents running</p>;
    }
    const resetWhen = formatResetWhen(headline.resetAt);
    const tone = headline.unlimited
      ? "text-foreground"
      : headline.percentLeft > 70
        ? "text-highlight"
        : headline.percentLeft >= 30
          ? "text-warning"
          : "text-danger";
    return (
      <p className="min-w-0 text-[15px] leading-6 text-foreground">
        <span className={`font-semibold tabular-nums ${tone}`}>
          {headline.unlimited ? "Unlimited" : `${headline.percentLeft}% left`}
        </span>
        {headline.windowLabel ? <span> {headline.windowLabel}</span> : null}
        {resetWhen ? <span className="text-muted">, resets {resetWhen}</span> : null}
      </p>
    );
  };

  const renderCard = (conn) => {
    const quota = quotaData[conn.id];
    const isLoading = loading[conn.id];
    const error = errors[conn.id];
    const isInactive = conn.isActive === false;
    const isCodex = conn.provider === "codex";
    const claudeReset = conn.provider === "claude" ? quota?.raw?.resetCredits : null;
    const resetLabel = isCodex ? "Codex reset credit" : "Claude limit reset";
    const resetCreditCount = getCodexResetCreditCount(quota);
    const isResettingLimit = resettingLimitId === conn.id;
    const rowBusy = deletingId === conn.id || togglingId === conn.id || isResettingLimit;
    const rawQuotas = (quota?.quotas || []).filter((row) => !(row.name === "error" && row.message));
    const visibleQuotas = filterQuotasByVisibility(conn.provider, rawQuotas, quotaVisibility);
    const hiddenQuotaRows = getHiddenQuotaRows(conn.provider, rawQuotas, quotaVisibility);
    const canAutoPing = Boolean(AUTO_PING_SETTINGS_KEYS[conn.provider]) && conn.authType === "oauth";
    const pingConfig = autoPingConfigs[conn.provider] || {};
    const autoPingOn = pingConfig.connections?.[conn.id] === true || pingConfig.schedules?.[conn.id]?.enabled === true;
    const claudeLimits = conn.provider === "claude" && quota?.raw?.limits?.length;
    const hasData = !isLoading && !error && !(quota?.message && !rawQuotas.length) && (claudeLimits || rawQuotas.length > 0);

    return (
      <Card
        key={conn.id}
        padding="none"
        className={`min-w-0 ${isInactive ? "opacity-60" : ""}`}
      >
        <div className="border-b border-w-8 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden bg-w-5">
                <ProviderIcon
                  src={`/providers/${conn.provider}.png`}
                  alt={conn.provider}
                  size={32}
                  className="object-contain"
                  fallbackText={conn.provider?.slice(0, 2).toUpperCase() || "PR"}
                />
              </div>
              <div className="min-w-0">
                <h3 className="truncate text-[13px] font-medium text-foreground">
                  {providerLabel(conn.provider, nodeNames)}
                </h3>
                {getConnectionLabel(conn) ? (
                  <p className="truncate text-[12px] text-muted">
                    {getConnectionLabel(conn)}
                  </p>
                ) : null}
                {getConnectionSecondaryLabel(conn) ? (
                  <p className="truncate text-[11px] text-faint">
                    {getConnectionSecondaryLabel(conn)}
                  </p>
                ) : null}
                {!isInactive && conn.scheduleState && <div className="mt-1"><ScheduleBadge state={conn.scheduleState} /></div>}
                {conn.provider === "kiro" && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Badge size="sm">{kiroMethodLabel(conn)}</Badge>
                    {kiroRegion(conn) && <Badge size="sm">{kiroRegion(conn)}</Badge>}
                    <Badge
                      size="sm"
                      variant={
                        isInactive
                          ? "neutral"
                          : conn.testStatus === "active" || conn.testStatus === "success"
                            ? "success"
                            : conn.testStatus === "error" || conn.testStatus === "expired" || conn.testStatus === "unavailable"
                              ? "danger"
                              : "neutral"
                      }
                      dot
                    >
                      {isInactive ? "disabled" : conn.testStatus || "unknown"}
                    </Badge>
                    {conn.providerSpecificData?.profileArn && (
                      <button
                        type="button"
                        onClick={() => copy(conn.providerSpecificData.profileArn, conn.id)}
                        title={conn.providerSpecificData.profileArn}
                        className="inline-flex max-w-full items-center gap-1 border border-w-10 px-1.5 text-[10px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
                      >
                        <span className="material-symbols-outlined text-[12px]">
                          {copied === conn.id ? "check" : "content_copy"}
                        </span>
                        <code className="truncate font-mono">
                          {conn.providerSpecificData.profileArn}
                        </code>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {(isCodex || claudeReset) && (
                <>
                  <Tooltip
                    text={
                      resetCreditCount > 0
                        ? claudeReset
                          ? `${resetCreditCount} reset${resetCreditCount === 1 ? "" : "s"} available - choose which one to use`
                          : `Use one ${resetLabel}. Available: ${resetCreditCount}`
                        : `No ${resetLabel}s available`
                    }
                  >
                    <button
                      type="button"
                      onClick={() => (claudeReset
                        ? handleViewClaudeResets(conn, claudeReset)
                        : setResetConfirmState({ connection: conn, resetCreditCount }))}
                      disabled={resetCreditCount <= 0 || isLoading || rowBusy}
                      aria-label={
                        resetCreditCount > 0
                          ? `Use one ${resetLabel}. ${resetCreditCount} available.`
                          : `No ${resetLabel}s available`
                      }
                      className={`flex h-8 min-w-10 items-center justify-center gap-1 border px-2 font-mono text-[11px] tabular-nums transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:cursor-not-allowed disabled:opacity-60 ${
                        resetCreditCount > 0
                          ? "border-highlight-border bg-highlight-soft text-highlight hover:bg-w-10"
                          : "border-w-10 bg-surface-2 text-muted"
                      }`}
                    >
                      {isResettingLimit ? (
                        <Spinner size="sm" />
                      ) : (
                        <span className="material-symbols-outlined text-[15px]">restart_alt</span>
                      )}
                      <span>{resetCreditCount}</span>
                    </button>
                  </Tooltip>
                  <Tooltip text={isCodex ? "View Codex reset credit expiry" : "View Claude Code reset expiry"}>
                    <button
                      type="button"
                      onClick={() => (isCodex ? handleViewCodexResetCredits(conn) : handleViewClaudeResets(conn, claudeReset))}
                      disabled={isLoading || rowBusy}
                      aria-label={isCodex ? "View Codex reset credit expiry" : "View Claude Code reset expiry"}
                      className="flex size-8 items-center justify-center border border-w-10 text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[17px]">schedule</span>
                    </button>
                  </Tooltip>
                </>
              )}
              <Tooltip text="Refresh quota">
                <button
                  type="button"
                  onClick={() => refreshProvider(conn.id, conn.provider)}
                  disabled={isLoading || rowBusy}
                  aria-label="Refresh quota"
                  className="flex size-8 items-center justify-center text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground disabled:opacity-50"
                >
                  {isLoading ? (
                    <Spinner size="sm" className="text-muted" />
                  ) : (
                    <span className="material-symbols-outlined text-[18px] text-muted">refresh</span>
                  )}
                </button>
              </Tooltip>
              <RowMenu
                label={`More actions for ${getConnectionLabel(conn) || providerLabel(conn.provider, nodeNames)}`}
                disabled={rowBusy}
                items={[
                  { label: "Usage hours", icon: "schedule", onClick: () => setHoursConnection(conn), active: conn.usageSchedule?.enabled === true },
                  canAutoPing && { label: "Auto-ping", icon: "bolt", onClick: () => setScheduleConnection(conn), active: autoPingOn },
                  { label: "Edit", icon: "edit", onClick: () => { setSelectedConnection(conn); setShowEditModal(true); } },
                  { label: "Delete", icon: "delete", onClick: () => setDeleteConfirmId(conn.id), danger: true },
                ]}
              />
              <div
                className="inline-flex items-center pl-0.5"
                title={
                  (conn.isActive ?? true)
                    ? "Disable connection"
                    : "Enable connection"
                }
              >
                <Toggle
                  size="sm"
                  aria-label={`Use ${getConnectionLabel(conn) || providerLabel(conn.provider, nodeNames)}`}
                  checked={conn.isActive ?? true}
                  disabled={rowBusy}
                  onChange={(nextActive) =>
                    handleToggleConnectionActive(conn.id, nextActive)
                  }
                />
              </div>
            </div>
          </div>
        </div>

        <div className="border-b border-w-8 px-4 py-2.5">
          {renderHeadline(conn, quota, isLoading, error, isInactive)}
        </div>

        {isLoading && (
          <div className="flex flex-col gap-2 px-4 py-3">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-1.5 w-full" />
            <Skeleton className="h-1.5 w-2/3" />
          </div>
        )}

        {hasData && (
          <div className="px-2 py-1.5">
            {claudeLimits ? (
              <ClaudeLimitsPanel
                limits={quota.raw.limits}
                resetCredits={quota.raw.resetCredits}
                weeklyBreakdown={quota.raw.weeklyBreakdown}
                usageCaps={quota.raw.usageCaps}
                usageCapState={quota.raw.usageCapState}
                busy={rowBusy || Boolean(resettingLimitId)}
                onUseGrant={(grant) => setResetConfirmState({ connection: conn, grant, resetCreditCount })}
              />
            ) : (
              <QuotaTable
                quotas={visibleQuotas}
                compact
                sortMode="default"
                showSortLabel={
                  conn.provider === "codex" && quotaSortMode !== "default"
                }
                onHideQuota={(quotaRow) => handleHideQuota(conn.provider, quotaRow)}
              />
            )}
            {quota?.message && rawQuotas.length > 0 && !error && !isLoading && (
              <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">{quota.message}</p>
            )}
            {hiddenQuotaRows.length > 0 && (
              <div className="mt-2 flex min-w-0 items-center gap-1.5 border-t border-w-5 px-1 pt-2 text-[11px] text-muted">
                <span className="material-symbols-outlined shrink-0 text-[14px] text-icon">visibility_off</span>
                <span className="shrink-0">Hidden:</span>
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap pb-1">
                  {hiddenQuotaRows.map((quotaRow) => (
                    <button
                      key={getQuotaVisibilityKey(quotaRow)}
                      type="button"
                      onClick={() => handleShowQuota(conn.provider, quotaRow)}
                      className="shrink-0 border border-w-10 px-1.5 py-0.5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground"
                      title="Show this quota row"
                    >
                      {quotaRow.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    );
  };

  const renderCompactRow = (conn, kind) => {
    const quota = quotaData[conn.id];
    const isLoading = loading[conn.id];
    const error = errors[conn.id];
    const isInactive = conn.isActive === false;
    const headline = getAccountHeadline(conn.provider, quota);
    const resetWhen = headline ? formatResetWhen(headline.resetAt) : null;
    const canAutoPing = Boolean(AUTO_PING_SETTINGS_KEYS[conn.provider]) && conn.authType === "oauth";
    const pingConfig = autoPingConfigs[conn.provider] || {};
    const autoPingOn = pingConfig.connections?.[conn.id] === true || pingConfig.schedules?.[conn.id]?.enabled === true;
    const rowBusy = deletingId === conn.id || togglingId === conn.id || resettingLimitId === conn.id;
    const headlineText = headline?.agents
      ? `${headline.agents.running} of ${headline.agents.max} agents running`
      : headline
      ? `${headline.unlimited ? "Unlimited" : `${headline.percentLeft}% left`}${headline.windowLabel ? ` ${headline.windowLabel}` : ""}${resetWhen ? `, resets ${resetWhen}` : ""}`
      : null;
    const statusText = kind === "off"
      ? "Switched off"
      : headlineText || (error || quota?.message ? "Usage could not be loaded" : "No quota data");
    const name = getConnectionLabel(conn) || providerLabel(conn.provider, nodeNames);
    return (
      <div key={conn.id} className="flex min-w-0 items-center gap-2.5 border-b border-w-5 px-3 py-2 last:border-b-0">
        <div className="flex size-6 shrink-0 items-center justify-center overflow-hidden bg-w-5">
          <ProviderIcon
            src={`/providers/${conn.provider}.png`}
            alt={conn.provider}
            size={20}
            className="object-contain"
            fallbackText={conn.provider?.slice(0, 2).toUpperCase() || "PR"}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] font-medium text-foreground">{providerLabel(conn.provider, nodeNames)}</span>
          {getConnectionLabel(conn) ? <span className="truncate text-[12px] text-muted">{getConnectionLabel(conn)}</span> : null}
        </div>
        <span className={`hidden min-w-0 max-w-[42%] truncate text-[12px] sm:block ${kind === "off" ? "text-muted" : "text-w-70"}`} title={statusText}>
          {statusText}
        </span>
        {isLoading ? <Spinner size="sm" className="text-muted" /> : null}
        {kind === "nodata" && !isLoading ? (
          <Button size="xs" variant="secondary" onClick={() => refreshProvider(conn.id, conn.provider)} disabled={rowBusy}>Retry</Button>
        ) : null}
        <RowMenu
          label={`More actions for ${name}`}
          disabled={rowBusy}
          items={[
            { label: "Usage hours", icon: "schedule", onClick: () => setHoursConnection(conn), active: conn.usageSchedule?.enabled === true },
            canAutoPing && { label: "Auto-ping", icon: "bolt", onClick: () => setScheduleConnection(conn), active: autoPingOn },
            { label: "Edit", icon: "edit", onClick: () => { setSelectedConnection(conn); setShowEditModal(true); } },
            { label: "Delete", icon: "delete", onClick: () => setDeleteConfirmId(conn.id), danger: true },
          ]}
        />
        <Toggle
          size="sm"
          aria-label={`Use ${name}`}
          checked={conn.isActive ?? true}
          disabled={rowBusy}
          onChange={(nextActive) => handleToggleConnectionActive(conn.id, nextActive)}
        />
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <div className="relative">
          <button
            type="button"
            onClick={() => setProviderMenuOpen((prev) => !prev)}
            className="flex h-8 items-center justify-between gap-1.5 border border-w-10 bg-surface px-2.5 text-[13px] text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5"
            aria-haspopup="menu"
            aria-expanded={providerMenuOpen}
            title="Filter providers"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {providerFilter === "all" ? (
                <span className="material-symbols-outlined text-[14px] text-icon">apps</span>
              ) : (
                <ProviderIcon
                  src={`/providers/${providerFilter}.png`}
                  alt={providerFilter}
                  size={18}
                  className="size-[18px] object-contain"
                  fallbackText={providerFilter.slice(0, 2).toUpperCase()}
                />
              )}
              <span className="hidden truncate lg:inline">{selectedProviderLabel}</span>
            </span>
            <span className="material-symbols-outlined text-[14px] text-icon">expand_more</span>
          </button>

          {providerMenuOpen && (
            <>
              <button
                type="button"
                className="fixed inset-0 z-30 bg-transparent"
                aria-label="Close provider filter"
                onClick={() => setProviderMenuOpen(false)}
              />
              <div className="absolute left-0 z-40 mt-1 w-64 border border-w-10 bg-surface-2 p-1 shadow-[var(--shadow-popup)] sm:w-72">
                <button
                  type="button"
                  onClick={() => {
                    if (shouldResetPage(providerFilter, "all")) {
                      setPage(1);
                    }
                    setProviderFilter("all");
                    setProviderMenuOpen(false);
                  }}
                  className={`flex h-[30px] w-full items-center gap-2 px-3 text-left text-[13px] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${providerFilter === "all" ? "bg-w-10 text-foreground" : "text-w-90 hover:bg-w-5"}`}
                >
                  <span className="material-symbols-outlined text-[16px] text-icon">apps</span>
                  <span className="font-medium">All providers</span>
                  {providerFilter === "all" && (
                    <span className="material-symbols-outlined ml-auto text-[16px] text-highlight">check</span>
                  )}
                </button>
                <div className="my-1 h-px bg-w-10" />
                <div className="max-h-72 overflow-y-auto">
                  {providerOptions.map((provider) => (
                    <button
                      key={provider}
                      type="button"
                      onClick={() => {
                        if (shouldResetPage(providerFilter, provider)) {
                          setPage(1);
                        }
                        setProviderFilter(provider);
                        setProviderMenuOpen(false);
                      }}
                      className={`flex h-[30px] w-full items-center gap-2 px-3 text-left text-[13px] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${providerFilter === provider ? "bg-w-10 text-foreground" : "text-w-90 hover:bg-w-5"}`}
                    >
                      <ProviderIcon
                        src={`/providers/${provider}.png`}
                        alt={provider}
                        size={18}
                        className="size-[18px] object-contain"
                        fallbackText={provider.slice(0, 2).toUpperCase()}
                      />
                      <span className="font-medium">{providerLabel(provider, nodeNames)}</span>
                      {providerFilter === provider && (
                        <span className="material-symbols-outlined ml-auto text-[16px] text-highlight">check</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="w-36">
          <Select
            value={accountFilter}
            onChange={(event) => {
              const nextValue = event.target.value;
              if (shouldResetPage(accountFilter, nextValue)) {
                setPage(1);
              }
              setAccountFilter(nextValue);
            }}
            options={ACCOUNT_FILTER_OPTIONS}
            placeholder="All accounts"
            aria-label="Filter accounts by status"
          />
        </div>

        <Button
          variant="secondary"
          size="md"
          icon="refresh"
          onClick={() => refreshAll(true)}
          disabled={refreshingAll}
          title="Refresh all"
          aria-label="Refresh all"
        >
          <span className="hidden sm:inline">Refresh</span>
        </Button>

        <RowMenu
          label="More options"
          disabled={bulkToggling}
          items={[
            {
              label: autoRefresh ? `Auto-refresh on (${countdown}s)` : "Auto-refresh off",
              icon: autoRefresh ? "toggle_on" : "toggle_off",
              active: autoRefresh,
              onClick: () => setAutoRefresh((prev) => !prev),
            },
            {
              label: expiringFirst ? "Expiring first on" : "Expiring first off",
              icon: "hourglass_top",
              active: expiringFirst,
              onClick: () => setExpiringFirst((prev) => !prev),
            },
            providerFilter === "codex" && {
              label: "Codex: default order",
              icon: "sort",
              active: quotaSortMode === "default",
              onClick: () => setQuotaSortMode("default"),
            },
            providerFilter === "codex" && {
              label: "Codex: lowest left first",
              icon: "arrow_upward",
              active: quotaSortMode === "remaining-asc",
              onClick: () => setQuotaSortMode("remaining-asc"),
            },
            providerFilter === "codex" && {
              label: "Codex: highest left first",
              icon: "arrow_downward",
              active: quotaSortMode === "remaining-desc",
              onClick: () => setQuotaSortMode("remaining-desc"),
            },
            {
              label: `Turn off empty (${depletedIds.length})`,
              icon: "block",
              disabled: depletedIds.length === 0,
              onClick: () => setBulkConfirm({ ids: depletedIds, isActive: false }),
            },
            {
              label: `Turn on available (${availableIds.length})`,
              icon: "check_circle",
              disabled: availableIds.length === 0,
              onClick: () => setBulkConfirm({ ids: availableIds, isActive: true }),
            },
          ]}
        />
      </div>

      {expiringFirst && (
        <div className="border border-warning/30 bg-warning-soft px-3 py-2 text-[12px] text-warning">
          Expiring-first sorts accounts by the next reset and applies within the current page.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {activeWithData.map(renderCard)}
      </div>

      {inactiveConnections.length > 0 && (
        <CollapsibleGroup
          title="Switched off"
          count={inactiveConnections.length}
          open={!collapsedGroups.off}
          onToggle={() => toggleGroup("off")}
        >
          {inactiveConnections.map((conn) => renderCompactRow(conn, "off"))}
        </CollapsibleGroup>
      )}

      {noDataConnections.length > 0 && (
        <CollapsibleGroup
          title="No data"
          count={noDataConnections.length}
          open={!collapsedGroups.nodata}
          onToggle={() => toggleGroup("nodata")}
        >
          {noDataConnections.map((conn) => renderCompactRow(conn, "nodata"))}
        </CollapsibleGroup>
      )}

      <div className="border border-w-10 bg-surface px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono text-[11px] text-muted">{connectionsPageSummary}</span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-32">
              <Select
                value={isCustomPageSize ? "custom" : String(pageSize)}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  if (nextValue === "custom") return;
                  const nextPageSize = Number.parseInt(nextValue, 10);
                  if (Number.isFinite(nextPageSize)) {
                    setPage(1);
                    setPageSize(nextPageSize);
                    setCustomPageSizeInput(String(nextPageSize));
                  }
                }}
                options={[...ACCOUNT_PAGE_SIZE_OPTIONS.map((option) => ({ value: String(option), label: `${option} / page` })), { value: "custom", label: "Custom" }]}
                placeholder="Per page"
                aria-label="Accounts per page"
              />
            </div>
            <input
              type="number"
              min="1"
              max={String(ACCOUNT_PAGE_SIZE_MAX)}
              inputMode="numeric"
              value={customPageSizeInput}
              onChange={(event) => setCustomPageSizeInput(event.target.value)}
              onBlur={() => {
                const parsedValue = Number.parseInt(customPageSizeInput, 10);
                if (!Number.isFinite(parsedValue)) {
                  setCustomPageSizeInput(String(pageSize));
                  return;
                }
                const nextPageSize = Math.min(ACCOUNT_PAGE_SIZE_MAX, Math.max(1, parsedValue));
                setPage(1);
                setPageSize(nextPageSize);
                setCustomPageSizeInput(String(nextPageSize));
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                const parsedValue = Number.parseInt(customPageSizeInput, 10);
                if (!Number.isFinite(parsedValue)) {
                  setCustomPageSizeInput(String(pageSize));
                  return;
                }
                const nextPageSize = Math.min(ACCOUNT_PAGE_SIZE_MAX, Math.max(1, parsedValue));
                setPage(1);
                setPageSize(nextPageSize);
                setCustomPageSizeInput(String(nextPageSize));
              }}
              className="h-8 w-20 border border-w-10 bg-well px-2 text-[13px] text-foreground hover:border-w-16 focus:border-w-40 focus:outline-none"
              aria-label="Custom accounts per page"
              placeholder="Custom"
            />
            <span className="font-mono text-[11px] text-muted">Page {pagination.page} / {pagination.totalPages}</span>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(1)}
              disabled={pagination.page <= 1 || connectionsLoading || refreshingAll}
            >
              First
            </Button>
            <Button
              variant="outline"
              size="sm"
              icon="chevron_left"
              onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
              disabled={pagination.page <= 1 || connectionsLoading || refreshingAll}
              aria-label="Previous accounts page"
              className="px-0"
            />
            <Button
              variant="outline"
              size="sm"
              icon="chevron_right"
              onClick={() => setPage((currentPage) => Math.min(pagination.totalPages, currentPage + 1))}
              disabled={pagination.page >= pagination.totalPages || connectionsLoading || refreshingAll}
              aria-label="Next accounts page"
              className="px-0"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(pagination.totalPages)}
              disabled={pagination.page >= pagination.totalPages || connectionsLoading || refreshingAll}
            >
              Last
            </Button>
          </div>
        </div>
      </div>

      <ConfirmModal
        isOpen={Boolean(bulkConfirm)}
        onClose={() => setBulkConfirm(null)}
        onConfirm={async () => {
          await bulkSetActive(bulkConfirm.ids, bulkConfirm.isActive);
          setBulkConfirm(null);
        }}
        title={bulkConfirm?.isActive ? "Turn on accounts?" : "Turn off accounts?"}
        message={`${bulkConfirm?.ids.length || 0} ${bulkConfirm?.ids.length === 1 ? "account" : "accounts"} on this page will be switched ${bulkConfirm?.isActive ? "on" : "off"}.`}
        confirmText={bulkConfirm?.isActive ? "Turn on" : "Turn off"}
        variant={bulkConfirm?.isActive ? "primary" : "danger"}
        loading={bulkToggling}
      />

      {hoursConnection && (
        <AccountScheduleModal
          key={hoursConnection.id}
          isOpen
          onClose={() => setHoursConnection(null)}
          connection={hoursConnection}
          onSaved={(saved) => setConnections((prev) => prev.map((c) => (
            c.id === saved.id ? { ...c, usageSchedule: saved.usageSchedule, scheduleState: saved.scheduleState } : c
          )))}
        />
      )}

      <ConfirmModal
        isOpen={Boolean(deleteConfirmId)}
        onClose={() => setDeleteConfirmId(null)}
        onConfirm={() => handleDeleteConnection(deleteConfirmId)}
        title="Delete connection?"
        message="This removes the connection and its stored credentials. This cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        loading={Boolean(deletingId)}
      />

      <ConfirmModal
        isOpen={Boolean(resetConfirmState)}
        onClose={() => {
          if (!resettingLimitId) setResetConfirmState(null);
        }}
        onConfirm={async () => {
          const connection = resetConfirmState?.connection;
          if (!connection) return;
          await handleResetCodexLimit(connection.id, connection.provider, resetConfirmState?.grant?.id || null);
          setResetConfirmState(null);
        }}
        title={resetConfirmState?.connection?.provider === "claude" ? "Reset Claude limits?" : "Reset Codex limit?"}
        message={resetConfirmState?.connection?.provider === "claude"
          ? `Use "${resetConfirmState.grant?.label || resetConfirmState.grant?.id || "reset"}" for ${getConnectionLabel(resetConfirmState.connection) || "this account"}. Refills ${clearsLabel(resetConfirmState.grant?.clears) || "limits"} now; your weekly reset day stays ${formatCreditDate(quotaData[resetConfirmState.connection.id]?.raw?.resetCredits?.weeklyResetsAt)}. This cannot be undone. ${resetConfirmState.grant?.resetsLeft ?? 0} of this reset left.`
          : `Use 1 Codex reset credit for ${getConnectionLabel(resetConfirmState?.connection || {}) || "this account"}. This cannot be undone. Remaining credits: ${resetConfirmState?.resetCreditCount ?? 0}.`}
        confirmText="Reset limit"
        cancelText="Cancel"
        variant="danger"
        loading={Boolean(resettingLimitId)}
      />

      <Modal
        isOpen={Boolean(resetCreditsState)}
        onClose={() => setResetCreditsState(null)}
        title={resetCreditsState?.data?.kind === "claude" ? "Claude Code Limit Resets" : "Codex Reset Credit Expiry"}
        size="2xl"
      >
        {resetCreditsState ? (
          <div className="space-y-3">
            <p className="truncate text-xs text-muted">
              {getConnectionLabel(resetCreditsState.connection) || (resetCreditsState.data?.kind === "claude" ? "Claude account" : "Codex account")}
            </p>
            {resetCreditsState.loading ? (
              <div className="flex flex-col gap-px border border-w-10 bg-w-10" role="status" aria-busy="true" aria-label="Loading reset credits">
                {[0, 1, 2, 3].map((row) => (
                  <div key={row} className="flex h-10 items-center gap-4 bg-surface px-4">
                    <Skeleton className="h-3 w-32" />
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="ml-auto h-3 w-20" />
                  </div>
                ))}
              </div>
            ) : resetCreditsState.error ? (
              <div className="border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">
                {resetCreditsState.error}
              </div>
            ) : resetCreditsState.data?.kind === "claude" && resetCreditsState.data.grants?.length ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between border border-w-10 bg-w-2 px-3 py-2 text-xs text-muted">
                  <span>{resetCreditsState.data.availableCount ?? 0} reset{resetCreditsState.data.availableCount === 1 ? "" : "s"} left</span>
                  <span>Weekly reset day: {formatCreditDate(resetCreditsState.data.weeklyResetsAt)}</span>
                </div>
                <div className="overflow-x-auto border border-w-10">
                  <table className="ui-table min-w-[640px]">
                    <thead>
                      <tr>
                        <th>Reset</th>
                        <th>Left</th>
                        <th>Refills</th>
                        <th>Use By</th>
                        <th>Remaining</th>
                        <th><span className="sr-only">Action</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {(resetCreditsState.data.grants || []).map((grant) => (
                        <tr key={grant.id}>
                          <td>
                            <div className="text-w-90">{grant.label || grant.id}</div>
                            <span className="mt-1 inline-block bg-highlight-soft px-1.5 py-0.5 font-mono text-[11px] text-highlight">
                              {claudeGrantStatus(grant)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap font-medium tabular-nums text-w-90">{grant.resetsLeft} / {grant.resetsTotal}</td>
                          <td className="text-muted">{clearsLabel(grant.clears) || "limits"}</td>
                          <td className="text-w-90">{formatCreditDate(grant.endsAt)}</td>
                          <td className="whitespace-nowrap font-medium text-w-90">{formatTimeRemaining(grant.endsAt)}</td>
                          <td className="whitespace-nowrap text-right">
                            {isGrantUsable(grant) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const connection = resetCreditsState.connection;
                                  setResetCreditsState(null);
                                  setResetConfirmState({ connection, grant, resetCreditCount: resetCreditsState.data.availableCount ?? 0 });
                                }}
                                disabled={Boolean(resettingLimitId)}
                                className="h-7 border border-w-10 bg-surface-2 px-2.5 text-[12px] font-medium text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 disabled:cursor-not-allowed disabled:opacity-50"
                                aria-label={`Use reset: ${grant.label || grant.id}`}
                              >
                                Use
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : resetCreditsState.data?.credits?.length ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between border border-w-10 bg-w-2 px-3 py-2 text-xs text-muted">
                  <span>{resetCreditsState.data.credits.length} reset credit{resetCreditsState.data.credits.length === 1 ? "" : "s"}</span>
                  <span>{resetCreditsState.data.availableCount ?? 0} available</span>
                </div>
                <div className="overflow-x-auto border border-w-10">
                  <table className="ui-table min-w-[560px]">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Granted At</th>
                        <th>Expires At</th>
                        <th>Remaining</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resetCreditsState.data.credits.map((credit, index) => (
                        <tr key={`${credit.status}-${credit.expiresAt || index}`}>
                          <td>
                            <span className="inline-block bg-highlight-soft px-1.5 py-0.5 font-mono text-[11px] text-highlight">
                              {credit.status || "unknown"}
                            </span>
                          </td>
                          <td className="text-muted">{formatCreditDate(credit.grantedAt)}</td>
                          <td className="text-w-90">{formatCreditDate(credit.expiresAt)}</td>
                          <td className="font-medium text-w-90">{formatTimeRemaining(credit.expiresAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="ui-empty px-3 py-8 text-center text-sm text-muted">
                {resetCreditsState.data?.kind === "claude" ? "No limit resets available for this account." : "No reset credit details returned for this account."}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <EditConnectionModal
        isOpen={showEditModal}
        connection={selectedConnection}
        proxyPools={proxyPools}
        onSave={handleUpdateConnection}
        onClose={() => {
          setShowEditModal(false);
          setSelectedConnection(null);
        }}
      />

      {scheduleConnection && (
        <AutoPingScheduleModal
          isOpen={!!scheduleConnection}
          onClose={() => setScheduleConnection(null)}
          connection={scheduleConnection}
          reactive={autoPingConfigs[scheduleConnection.provider]?.connections?.[scheduleConnection.id] === true}
          schedule={autoPingConfigs[scheduleConnection.provider]?.schedules?.[scheduleConnection.id] || null}
          onSave={(result) => handleSaveAutoPing(scheduleConnection.id, scheduleConnection.provider, result)}
        />
      )}
    </div>
  );
}
