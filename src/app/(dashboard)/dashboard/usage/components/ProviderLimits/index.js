"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import ProviderIcon from "@/shared/components/ProviderIcon";
import Badge from "@/shared/components/Badge";
import LimitsSkeleton, { LIMITS_TEXT, LIMITS_TITLE } from "./LimitsSkeleton";
import OverallStatus from "./OverallStatus";
import ProviderDetail from "./ProviderDetail";
import ProviderList from "./ProviderList";
import { buildAccount, buildProvider, overallStatus, sortProviders } from "./limitsModel";
import useLimitUsage from "./useLimitUsage";
import { formatCredit } from "./runwayParts";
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
  buildLoadingState,
  filterQuotaStateByConnections,
  getConnectionsEmptyMessage,
  getPageSizeLabel,
  getConnectionsPaginationSummary,
  getSafePagination,
  getSafeTotals,
  getPaginationPageValue,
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
  getAccountHeadline,
  formatResetWhen,
} from "./utils";
import { Button, ConfirmModal, EmptyState, Modal, PageHeader, Select, Skeleton, Spinner } from "@/shared/components/ui";
import { useNotificationStore } from "@/store/notificationStore";
import { USAGE_SUPPORTED_PROVIDERS, AI_PROVIDERS } from "@/shared/constants/providers";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import lazyDialog from "@/shared/components/lazyDialog";
import { primeJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";
import { rememberNodeIcons } from "@/shared/utils/providerIcon";
import RowMenu from "@/shared/components/RowMenu";
import ScheduleBadge from "@/shared/components/ScheduleBadge";

const EditConnectionModal = lazyDialog(() => import("@/shared/components/EditConnectionModal"));
const AccountScheduleModal = lazyDialog(() => import("@/shared/components/AccountScheduleModal"));
const loadRuleModal = () => import("./LimitRuleModal");
const loadSpeedModal = () => import("./SpeedModal");
const LimitRuleModal = lazyDialog(loadRuleModal);
const SpeedModal = lazyDialog(loadSpeedModal);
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

const NODES_URL = "/api/provider-nodes";
const VIEW_KEY = "limits/view";
const STORED_QUOTA_MAX_AGE_MS = 60 * 60 * 1000;
const FIRST_LOAD_MAX_MS = 4000;
const DESKTOP_QUERY = "(min-width: 1024px)";

const nodeNamesOf = (data) => Object.fromEntries((data?.nodes || []).filter((node) => node?.id && node?.name).map((node) => [node.id, node.name]));

function storedQuotas(list) {
  const stored = getQuotaCache();
  const oldest = Date.now() - STORED_QUOTA_MAX_AGE_MS;
  return Object.fromEntries(list.filter(({ id }) => Date.parse(stored[id]?.cachedAt || "") > oldest).map(({ id }) => [id, stored[id]]));
}

const AUTO_PING_SETTINGS_KEYS = {
  claude: "claudeAutoPing",
  codex: "codexAutoPing",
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
  const peek = usePeekJson();
  const [known] = useState(() => peek(VIEW_KEY) || null);
  const [connections, setConnections] = useState(known?.connections || []);
  const [quotaData, setQuotaData] = useState(known?.quotaData || {});
  const [loading, setLoading] = useState({});
  const [errors, setErrors] = useState({});
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [autoPingConfigs, setAutoPingConfigs] = useState({ claude: {}, codex: {} });
  const [scheduleConnection, setScheduleConnection] = useState(null);
  const [hoursConnection, setHoursConnection] = useState(null);
  const [bulkConfirm, setBulkConfirm] = useState(null);
  const [hasHydratedAutoRefresh, setHasHydratedAutoRefresh] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [countdown, setCountdown] = useState(60);
  const [connectionsLoading, setConnectionsLoading] = useState(!known);
  const [waited, setWaited] = useState(false);
  const [settled, setSettled] = useState(Boolean(known));
  const [deletingId, setDeletingId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);
  const [resettingLimitId, setResettingLimitId] = useState(null);
  const [resetConfirmState, setResetConfirmState] = useState(null);
  const [resetCreditsState, setResetCreditsState] = useState(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedConnection, setSelectedConnection] = useState(null);
  const [nodeNames, setNodeNames] = useState(() => { const nodes = peek(NODES_URL); return nodes ? nodeNamesOf(nodes) : null; });
  const [proxyPools, setProxyPools] = useState([]);
  const [picked, setPicked] = useState(() => searchParams?.get("provider") || null);
  const [pinned, setPinned] = useState(null);
  const [showOff, setShowOff] = useState(false);
  const limitUsage = useLimitUsage();
  const [ruleTarget, setRuleTarget] = useState(null);
  const [ruleBusy, setRuleBusy] = useState(false);
  const [speedTarget, setSpeedTarget] = useState(null);
  const listScroll = useRef(0);
  const selectProvider = useCallback((provider) => {
    setPicked(provider);
    const region = document.querySelector(".app-scroll-region");
    if (region && !window.matchMedia(DESKTOP_QUERY).matches) {
      if (provider) listScroll.current = region.scrollTop;
      requestAnimationFrame(() => region.scrollTo({ top: provider ? 0 : listScroll.current }));
    }
    const params = new URLSearchParams(searchParams?.toString() || "");
    if (provider) params.set("provider", provider);
    else params.delete("provider");
    const query = params.toString();
    window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
  }, [pathname, searchParams]);
  const [quotaVisibility, setQuotaVisibility] = useState({});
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
  const [totals, setTotals] = useState(known?.totals || {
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
          accountStatus: "all",
          sort: "priority",
        });

        const response = await fetch(
          `/api/providers/client?${params.toString()}`,
        );
        if (!response.ok) throw new Error("Failed to fetch connections");

        const data = await response.json();
        const connectionList = data.connections || [];
        const nextPagination = getSafePagination(data.pagination, pageSize);
        const nextTotals = getSafeTotals(data.totals, connectionList.length);

        setConnections(connectionList);
        setPagination(nextPagination);
        setTotals(nextTotals);
        setPage(getPaginationPageValue(data.pagination, targetPage));
        return connectionList;
      } catch (error) {
        console.error("Error fetching connections:", error);
        setConnections([]);
        setPagination({ page: 1, pageSize, total: 0, totalPages: 1 });
        setTotals({ eligibleConnections: 0, providerFilteredConnections: 0 });
        return [];
      }
    },
    [page, pageSize],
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

    } catch (error) {
      console.error("Error refreshing all providers:", error);
    } finally {
      setRefreshingAll(false);
    }
  }, [refreshingAll, fetchConnections, fetchQuota, page]);

  useEffect(() => {
    const initializeData = async () => {
      const visibleConnections = await fetchConnections(page);
      setLoading(buildLoadingState(visibleConnections));
      setErrors((prev) =>
        filterQuotaStateByConnections(prev, visibleConnections),
      );
      setQuotaData((prev) => ({ ...storedQuotas(visibleConnections), ...filterQuotaStateByConnections(prev, visibleConnections) }));

      setConnectionsLoading(false);

      await Promise.all(
        visibleConnections.map((conn) => fetchQuota(conn.id, conn.provider)),
      );
      setSettled(true);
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
    fetch(NODES_URL, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          rememberNodeIcons(data.nodes);
          primeJson(NODES_URL, data);
        }
        setNodeNames((current) => (data ? nodeNamesOf(data) : current || {}));
      })
      .catch(() => setNodeNames((current) => current || {}));
  }, []);

  useEffect(() => {
    if (!connectionsLoading) primeJson(VIEW_KEY, { connections, quotaData, totals });
  }, [connections, connectionsLoading, quotaData, totals]);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), FIRST_LOAD_MAX_MS);
    return () => clearTimeout(timer);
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

  const activeConnections = useMemo(() => connections.filter((conn) => conn.isActive !== false), [connections]);
  const inactiveConnections = useMemo(() => connections.filter((conn) => conn.isActive === false), [connections]);

  const providers = useMemo(() => {
    const groups = Map.groupBy(activeConnections, (conn) => conn.provider);
    return sortProviders([...groups].map(([provider, list]) => ({
      ...buildProvider({
        provider,
        label: providerLabel(provider, nodeNames),
        accounts: list.map((conn) => {
          const entry = quotaData[conn.id] || null;
          const quotas = (entry?.quotas || []).filter((quota) => quota.name !== "error");
          return buildAccount(conn, {
            entry,
            quotas: filterQuotasByVisibility(provider, quotas, quotaVisibility),
            hidden: getHiddenQuotaRows(provider, quotas, quotaVisibility),
            loading: Boolean(loading[conn.id]),
            error: errors[conn.id] || null,
          });
        }),
      }),
      iconSrc: `/providers/${provider}.png`,
    })));
  }, [activeConnections, errors, loading, nodeNames, quotaData, quotaVisibility]);

  const overall = useMemo(() => overallStatus(providers), [providers]);
  const firstLoad = connectionsLoading || nodeNames === null || (!settled && !waited && overall.loading);
  useEffect(() => {
    if (firstLoad) return;
    loadSpeedModal();
    loadRuleModal();
  }, [firstLoad]);
  const ruleCounts = useMemo(() => Object.fromEntries(providers.map(({ provider }) => [provider, limitUsage.rules.filter((rule) => rule.provider === provider).length])), [limitUsage.rules, providers]);
  const firstProvider = !overall.loading && providers.length > 0 ? providers[0].provider : null;
  useEffect(() => {
    if (firstProvider) setPinned((current) => current || firstProvider);
  }, [firstProvider]);
  const openProvider = providers.find((item) => item.provider === picked) || null;
  const shownProvider = openProvider || providers.find((item) => item.provider === pinned) || providers[0] || null;
  const shownRules = limitUsage.rules.filter((rule) => rule.provider === shownProvider?.provider);

  const changeRule = async (request) => {
    setRuleBusy(true);
    try {
      const response = await request;
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) return body.message || "Could not save the rule";
      await limitUsage.reload();
      setRuleTarget(null);
      return null;
    } catch {
      return "Could not reach the router";
    } finally {
      setRuleBusy(false);
    }
  };

  const saveRule = async (rule) => {
    const message = await changeRule(fetch("/api/limits/rules", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rule) }));
    if (!message) notify.success(`Rule for ${rule.model} saved. It applies from the next request.`);
    return message;
  };

  const removeRule = async ({ provider, model }) => {
    const message = await changeRule(fetch(`/api/limits/rules?${new URLSearchParams({ provider, model })}`, { method: "DELETE" }));
    if (message) notify.error(message);
    else notify.success(`Rule for ${model} removed.`);
  };

  // Connection is depleted when any quota entry hit the threshold
  const isConnectionDepleted = (conn) => {
    const quotas = quotaData[conn.id]?.quotas;
    if (!quotas?.length) return false;
    return quotas.some((q) => {
      if (!q.total || q.total <= 0 || q.emptyMessage === "Live") return false;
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

  const depletedIds = connections.filter((c) => (c.isActive ?? true) && isConnectionDepleted(c)).map((c) => c.id);
  const availableIds = connections
    .filter((c) => !(c.isActive ?? true) && quotaData[c.id]?.quotas?.length > 0 && !isConnectionDepleted(c))
    .map((c) => c.id);

  const hasEligibleConnections = totals.eligibleConnections > 0;
  const emptyState = getConnectionsEmptyMessage(totals, "all", "all");
  const connectionsPageSummary = getConnectionsPaginationSummary(pagination);
  const isCustomPageSize = !ACCOUNT_PAGE_SIZE_OPTIONS.includes(pageSize);
  const pageSizeLabel = getPageSizeLabel(pageSize, isCustomPageSize);

  if (firstLoad) return <LimitsSkeleton />;

  if (!hasEligibleConnections) {
    return (
      <PageHeader title={LIMITS_TITLE} description={LIMITS_TEXT}>
      <EmptyState
        icon="cloud_off"
        title="No providers connected"
        description="Connect to providers with OAuth to track your API quota limits and usage."
        actionLabel="Open providers"
        onAction={() => router.push("/dashboard/providers")}
      />
      </PageHeader>
    );
  }

  if (!connections.length) {
    return (
      <PageHeader title={LIMITS_TITLE} description={LIMITS_TEXT}>
      <EmptyState
        icon={emptyState.icon}
        title={emptyState.title}
        description={emptyState.description}
      />
      </PageHeader>
    );
  }

  const accountMenu = (conn, rowBusy) => {
    const isCodex = conn.provider === "codex";
    const claudeReset = conn.provider === "claude" ? quotaData[conn.id]?.raw?.resetCredits : null;
    const canAutoPing = Boolean(AUTO_PING_SETTINGS_KEYS[conn.provider]) && conn.authType === "oauth";
    const pingConfig = autoPingConfigs[conn.provider] || {};
    const autoPingOn = pingConfig.connections?.[conn.id] === true || pingConfig.schedules?.[conn.id]?.enabled === true;
    return (
      <RowMenu
        label={`More actions for ${getConnectionLabel(conn) || providerLabel(conn.provider, nodeNames)}`}
        disabled={rowBusy}
        items={[
          { label: "Usage hours", icon: "schedule", onClick: () => setHoursConnection(conn), active: conn.usageSchedule?.enabled === true },
          canAutoPing && { label: "Auto-ping", icon: "bolt", onClick: () => setScheduleConnection(conn), active: autoPingOn },
          (isCodex || claudeReset) && { label: "Limit resets", icon: "restart_alt", onClick: () => (isCodex ? handleViewCodexResetCredits(conn) : handleViewClaudeResets(conn, claudeReset)) },
          { label: "Edit", icon: "edit", onClick: () => { setSelectedConnection(conn); setShowEditModal(true); } },
          { label: "Delete", icon: "delete", onClick: () => setDeleteConfirmId(conn.id), danger: true },
        ]}
      />
    );
  };

  const renderAccountBadges = (conn) => {
    const secondary = getConnectionSecondaryLabel(conn);
    return (
      <>
        {secondary && <span className="min-w-0 truncate text-[12px] text-muted" title={secondary}>{secondary}</span>}
        {conn.scheduleState && <ScheduleBadge state={conn.scheduleState} />}
        {conn.provider === "kiro" && (
                  <span className="flex flex-wrap items-center gap-1">
                    <Badge size="sm">{kiroMethodLabel(conn)}</Badge>
                    {kiroRegion(conn) && <Badge size="sm">{kiroRegion(conn)}</Badge>}
                    <Badge
                      size="sm"
                      variant={
                        conn.testStatus === "active" || conn.testStatus === "success"
                            ? "success"
                            : conn.testStatus === "error" || conn.testStatus === "expired" || conn.testStatus === "unavailable"
                              ? "danger"
                              : "neutral"
                      }
                      dot
                    >
                      {conn.testStatus || "unknown"}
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
          </span>
        )}
      </>
    );
  };

  const renderAccountActions = (conn) => {
    const isLoading = Boolean(loading[conn.id]);
    const isResettingLimit = resettingLimitId === conn.id;
    const rowBusy = deletingId === conn.id || togglingId === conn.id || isResettingLimit;
    const credits = conn.provider === "codex" ? getCodexResetCreditCount(quotaData[conn.id]) : 0;
    const name = getConnectionLabel(conn) || providerLabel(conn.provider, nodeNames);
    return (
      <div className="flex items-center gap-1">
        {credits > 0 && (
          <Tooltip text="Use one Codex reset credit">
            <button
              type="button"
              onClick={() => setResetConfirmState({ connection: conn, resetCreditCount: credits })}
              disabled={isLoading || rowBusy}
              aria-label={`Use one Codex reset credit. ${credits} available.`}
              className="flex h-8 min-w-10 items-center justify-center gap-1 border border-highlight-border bg-highlight-soft px-2 text-[12px] tabular-nums text-highlight transition-[background-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isResettingLimit ? <Spinner size="sm" /> : <span className="material-symbols-outlined text-[15px]" aria-hidden="true">restart_alt</span>}
              <span>{credits}</span>
            </button>
          </Tooltip>
        )}
        <Tooltip text="Refresh">
          <button
            type="button"
            onClick={() => refreshProvider(conn.id, conn.provider)}
            disabled={isLoading || rowBusy}
            aria-label={`Refresh ${name}`}
            className="flex size-8 items-center justify-center text-icon transition-[background-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 disabled:opacity-50"
          >
            {isLoading ? <Spinner size="sm" className="text-muted" /> : <span className="material-symbols-outlined text-[18px]" aria-hidden="true">refresh</span>}
          </button>
        </Tooltip>
        {accountMenu(conn, rowBusy)}
        <Toggle
          size="sm"
          className="pl-1"
          aria-label={`Use ${name}`}
          title={`Turn off ${name}`}
          checked
          disabled={rowBusy}
          onChange={(nextActive) => handleToggleConnectionActive(conn.id, nextActive)}
        />
      </div>
    );
  };

  const renderOffRow = (conn) => {
    const rowBusy = deletingId === conn.id || togglingId === conn.id;
    const label = providerLabel(conn.provider, nodeNames);
    const name = getConnectionLabel(conn);
    return (
      <div key={conn.id} className="flex min-w-0 items-center gap-2.5 border-b border-w-5 px-3 py-1.5 last:border-b-0">
        <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden bg-w-5">
          <ProviderIcon src={`/providers/${conn.provider}.png`} alt="" size={20} fallbackText={label.slice(0, 2).toUpperCase()} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-w-90" title={label}>{label}</span>
          {name && <span className="block truncate text-[12px] text-muted" title={name}>{name}</span>}
        </span>
        {accountMenu(conn, rowBusy)}
        <Toggle
          size="sm"
          className="pl-1"
          aria-label={`Use ${name || label}`}
          title={`Turn on ${name || label}`}
          checked={false}
          disabled={rowBusy}
          onChange={(nextActive) => handleToggleConnectionActive(conn.id, nextActive)}
        />
      </div>
    );
  };

  const pageActions = (
    <>
      <Button
        variant="secondary"
        size="md"
        icon="refresh"
        onClick={() => refreshAll(true)}
        loading={refreshingAll}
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
    </>
  );

  return (
    <PageHeader title={LIMITS_TITLE} description={LIMITS_TEXT} actions={pageActions}>
      <div className="flex flex-col gap-4">
        <div className={openProvider ? "hidden lg:block" : ""}>
          <OverallStatus overall={overall} onSelect={selectProvider} />
        </div>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[420px_minmax(0,1fr)]">
          <div className={`min-w-0 flex-col gap-4 ${openProvider ? "hidden lg:flex" : "flex"}`}>
            {providers.length > 0 && <ProviderList providers={providers} selected={shownProvider?.provider} speed={limitUsage.speed} ruleCounts={ruleCounts} onSelect={selectProvider} />}
            {inactiveConnections.length > 0 && (
              <CollapsibleGroup title="Switched off" count={inactiveConnections.length} open={showOff || !providers.length} onToggle={() => setShowOff((open) => !open)}>
                {inactiveConnections.map(renderOffRow)}
              </CollapsibleGroup>
            )}
          </div>
          <div className={`min-w-0 lg:sticky lg:top-0 ${openProvider ? "" : "hidden lg:block"}`}>
            {shownProvider ? (
              <ProviderDetail
                key={shownProvider.provider}
                provider={shownProvider}
                speed={limitUsage.speed[shownProvider.provider]}
                usage={limitUsage.providers[shownProvider.provider]}
                usageStatus={limitUsage.status}
                rules={shownRules}
                ruleBusy={ruleBusy}
                grantBusy={Boolean(resettingLimitId)}
                onSpeed={() => setSpeedTarget({ provider: shownProvider.provider, label: shownProvider.label, accounts: shownProvider.accounts.length })}
                onEditRule={(entry) => setRuleTarget({ provider: shownProvider.provider, label: shownProvider.label, runway: shownProvider.runway, entry, rule: shownRules.find((rule) => rule.model === entry.model) || null })}
                onRemoveRule={removeRule}
                onRetryUsage={limitUsage.reload}
                onRetryAccount={(conn) => refreshProvider(conn.id, conn.provider)}
                onBack={() => selectProvider(null)}
                onHideQuota={(conn, quota) => handleHideQuota(conn.provider, quota)}
                onShowQuota={(conn, quota) => handleShowQuota(conn.provider, quota)}
                onUseGrant={(conn, grant) => setResetConfirmState({ connection: conn, grant, resetCreditCount: grant.resetsLeft })}
                renderAccountActions={renderAccountActions}
                renderAccountBadges={renderAccountBadges}
              />
            ) : (
              <p className="border border-w-10 bg-surface px-4 py-6 text-[13px] text-muted">Every account is switched off. Turn one on to see its limits.</p>
            )}
          </div>
        </div>

        {(pagination.totalPages > 1 || pageSize !== CONNECTIONS_PAGE_SIZE) && (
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
        )}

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

        {ruleTarget && (
          <LimitRuleModal
            key={`${ruleTarget.provider}/${ruleTarget.entry.model}`}
            isOpen
            target={ruleTarget}
            saving={ruleBusy}
            onClose={() => setRuleTarget(null)}
            onSave={saveRule}
            onRemove={removeRule}
          />
        )}

        {speedTarget && (
          <SpeedModal isOpen provider={speedTarget.provider} label={speedTarget.label} accounts={speedTarget.accounts} onClose={() => setSpeedTarget(null)} />
        )}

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
    </PageHeader>
  );
}
