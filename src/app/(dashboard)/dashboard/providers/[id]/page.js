"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Card, Button, Badge, Modal, CardSkeleton, Skeleton, PageHeader, Toggle, ConfirmModal, SegmentedControl, EmptyState, Select } from "@/shared/components/ui";
import NoAuthProxyCard from "@/shared/components/NoAuthProxyCard";
import { useNotificationStore } from "@/store/notificationStore";
import { OAUTH_PROVIDERS, APIKEY_PROVIDERS, FREE_PROVIDERS, FREE_TIER_PROVIDERS, WEB_COOKIE_PROVIDERS, getProviderAlias, isOpenAICompatibleProvider, isAnthropicCompatibleProvider, AI_PROVIDERS, THINKING_CONFIG } from "@/shared/constants/providers";
import { getModelsByProviderId, getModelKind } from "@/shared/constants/models";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { GATEWAY_EFFORT_LEVELS } from "open-sse/config/gatewayEffort.js";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { fetchSuggestedModels } from "@/shared/utils/providerModelsFetcher";
import { applyQoderModelNames, getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";
import OperatorProvider from "./OperatorProvider";
import useDashboardRole from "@/shared/hooks/useDashboardRole";
import ModelRow from "./ModelRow";
import PassthroughModelsSection from "./PassthroughModelsSection";
import CompatibleModelsSection from "./CompatibleModelsSection";
import ConnectionRow from "./ConnectionRow";
import CustomConfigCard from "./CustomConfigCard";
import AgentLimitsCard from "./AgentLimitsCard";
import useComboStatus from "@/shared/hooks/useComboStatus";
import { buildModelOptions } from "./agentLimitsForm";
import WebLoginButton, { WEB_LOGIN_PROVIDERS } from "../components/WebLoginButton.js";
import MinimaxLeaseButton from "../components/MinimaxLeaseButton.js";
import { getScheduleSlotLabels } from "@/shared/services/quotaPingSchedule";
import lazyDialog from "@/shared/components/lazyDialog";

const OAuthModal = lazyDialog(() => import("@/shared/components/OAuthModal"));
const KiroOAuthWrapper = lazyDialog(() => import("@/shared/components/KiroOAuthWrapper"));
const CursorAuthModal = lazyDialog(() => import("@/shared/components/CursorAuthModal"));
const ZedAuthModal = lazyDialog(() => import("@/shared/components/ZedAuthModal"));
const XiaomiMimoAuthModal = lazyDialog(() => import("@/shared/components/XiaomiMimoAuthModal"));
const IFlowCookieModal = lazyDialog(() => import("@/shared/components/IFlowCookieModal"));
const GitLabAuthModal = lazyDialog(() => import("@/shared/components/GitLabAuthModal"));
const EditConnectionModal = lazyDialog(() => import("@/shared/components/EditConnectionModal"));
const AddApiKeyModal = lazyDialog(() => import("./AddApiKeyModal"));
const EditCompatibleNodeModal = lazyDialog(() => import("./EditCompatibleNodeModal"));
const AddCustomModelModal = lazyDialog(() => import("./AddCustomModelModal"));
const BulkImportCodexModal = lazyDialog(() => import("./BulkImportCodexModal"));
const BulkImportGrokCliModal = lazyDialog(() => import("./BulkImportGrokCliModal"));
const AutoPingScheduleModal = lazyDialog(() => import("./AutoPingScheduleModal"));
const UsageLimitsModal = lazyDialog(() => import("./UsageLimitsModal"));
const AccountScheduleModal = lazyDialog(() => import("@/shared/components/AccountScheduleModal"));

const ONE_BY_ONE_DELAY_MS = 1000;

const MCODE_LEASE_PROVIDERS = new Set(["minimax-code", "minimax-code-global"]);

// Providers whose registry list is only an offline fallback: the dashboard
// renders the live per-connection catalog from GET /api/providers/[id]/models
// when one resolves, and falls back to the static rows otherwise.
const LIVE_MODEL_CATALOG_PROVIDERS = new Set(["cursor", "zed", "claude", "commandcode"]);

const AUTO_PING_SETTINGS_KEYS = {
  claude: "claudeAutoPing",
  codex: "codexAutoPing",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function AdminProviderDetail() {
  const params = useParams();
  const router = useRouter();
  const providerId = params.id;
  const { getCaps } = useModelCaps();
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [providerNode, setProviderNode] = useState(null);
  const [proxyPools, setProxyPools] = useState([]);
  const [showOAuthModal, setShowOAuthModal] = useState(false);
  const [showXiaomiMimoModal, setShowXiaomiMimoModal] = useState(false);
  const [showIFlowCookieModal, setShowIFlowCookieModal] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [showAddApiKeyModal, setShowAddApiKeyModal] = useState(false);
  const [addConnectionError, setAddConnectionError] = useState("");
  const [showBulkImportCodex, setShowBulkImportCodex] = useState(false);
  const [showBulkImportGrokCli, setShowBulkImportGrokCli] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showEditNodeModal, setShowEditNodeModal] = useState(false);
  const [showBulkProxyModal, setShowBulkProxyModal] = useState(false);
  const [selectedConnection, setSelectedConnection] = useState(null);
  const [modelAliases, setModelAliases] = useState({});
  const [customModels, setCustomModels] = useState([]);
  const [modelTestResults, setModelTestResults] = useState({});
  const [modelsTestError, setModelsTestError] = useState("");
  const [testingModelIds, setTestingModelIds] = useState(() => new Set());
  const [showAddCustomModel, setShowAddCustomModel] = useState(false);
  const [selectedConnectionIds, setSelectedConnectionIds] = useState([]);
  const [bulkProxyPoolId, setBulkProxyPoolId] = useState("__none__");
  const [bulkUpdatingProxy, setBulkUpdatingProxy] = useState(false);
  const [providerStrategy, setProviderStrategy] = useState(null);
  const [providerStickyLimit, setProviderStickyLimit] = useState("");
  const [thinkingMode, setThinkingMode] = useState("auto");
  const [savingThinking, setSavingThinking] = useState(false);
  const [autoPing, setAutoPing] = useState({ enabled: false, connections: {}, schedules: {} });
  const [scheduleConnection, setScheduleConnection] = useState(null);
  const [usageLimitsConnection, setUsageLimitsConnection] = useState(null);
  const [scheduleHoursConnection, setScheduleHoursConnection] = useState(null);
  const [suggestedModels, setSuggestedModels] = useState([]);
  const [liveModels, setLiveModels] = useState([]);
  // Live-catalog fetch warning/error (surfaced for zed only; cursor behavior unchanged).
  const [liveModelsError, setLiveModelsError] = useState(null);
  const [kiloFreeModels, setKiloFreeModels] = useState([]);
  const [disabledModelIds, setDisabledModelIds] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const [showAgRiskModal, setShowAgRiskModal] = useState(false);
  const [oneByOneRunning, setOneByOneRunning] = useState(false);
  const [oneByOneStopping, setOneByOneStopping] = useState(false);
  const [oneByOneCurrentConnectionId, setOneByOneCurrentConnectionId] = useState(null);
  const [oneByOneResults, setOneByOneResults] = useState({});
  const [oneByOneSummary, setOneByOneSummary] = useState(null);
  const stopOneByOneRef = useRef(false);
  const [importingQoderModels, setImportingQoderModels] = useState(false);
  const [importingClineModels, setImportingClineModels] = useState(false);
  const { copied, copy } = useCopyToClipboard();
  const notify = useNotificationStore();

  const AG_RISK_STORAGE_KEY = "ag_risk_confirmed";

  const openOAuthConnection = () => {
    setShowOAuthModal(true);
  };

  const triggerOAuthConnection = () => {
    if (providerId === "antigravity" && typeof window !== "undefined") {
      const confirmed = window.localStorage.getItem(AG_RISK_STORAGE_KEY) === "true";
      if (!confirmed) {
        setShowAgRiskModal(true);
        return;
      }
    }
    // Xiaomi Desktop: auto-import local credentials first, OAuth as fallback
    if (providerId === "xiaomi-mimo") {
      setShowXiaomiMimoModal(true);
      return;
    }
    if (isOAuth) {
      openOAuthConnection();
      return;
    }
    setAddConnectionError("");
    setShowAddApiKeyModal(true);
  };

  const triggerApiKeyConnection = () => {
    setAddConnectionError("");
    setShowAddApiKeyModal(true);
  };

  const triggerAddConnection = () => {
    if (isOAuth) {
      triggerOAuthConnection();
      return;
    }
    triggerApiKeyConnection();
  };

  const handleAgRiskConfirm = () => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AG_RISK_STORAGE_KEY, "true");
    }
    setShowAgRiskModal(false);
    if (isOAuth) {
      openOAuthConnection();
      return;
    }
    triggerApiKeyConnection();
  };

  const providerInfo = providerNode
    ? {
        id: providerNode.id,
        name: providerNode.name || (providerNode.type === "anthropic-compatible" ? "Anthropic Compatible" : "OpenAI Compatible"),
        color: providerNode.type === "anthropic-compatible" ? "#D97757" : "#10A37F",
        textIcon: providerNode.type === "anthropic-compatible" ? "AC" : "OC",
        apiType: providerNode.apiType,
        baseUrl: providerNode.baseUrl,
        type: providerNode.type,
      }
    : (OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId] || WEB_COOKIE_PROVIDERS[providerId]);
  const authModes = providerInfo?.authModes || [];
  const isOAuth = !!OAUTH_PROVIDERS[providerId] || !!FREE_PROVIDERS[providerId] || authModes.includes("oauth");
  const supportsApiKeyAuth = !!APIKEY_PROVIDERS[providerId] || authModes.includes("apikey");
  const isFreeNoAuth = !!FREE_PROVIDERS[providerId]?.noAuth;
  const staticModels = getModelsByProviderId(providerId);
  const models = LIVE_MODEL_CATALOG_PROVIDERS.has(providerId) && liveModels.length > 0
    ? liveModels
    : applyQoderModelNames(staticModels, customModels, getProviderAlias(providerId));
  const providerAlias = getProviderAlias(providerId);
  
  const isOpenAICompatible = isOpenAICompatibleProvider(providerId);
  const isAnthropicCompatible = isAnthropicCompatibleProvider(providerId);
  const isCompatible = isOpenAICompatible || isAnthropicCompatible;
  const hasDualAuthModes = !isCompatible && isOAuth && supportsApiKeyAuth;
  const oauthConnectionLabel =
    providerId === "xai" ? "Grok Build OAuth"
    : providerId === "grok-cli" ? "Grok CLI Device Login"
    : providerId === "kimi" ? "Kimi Coding OAuth"
    : "OAuth";
  const apiKeyConnectionLabel =
    providerId === "xai" ? "xAI API Key"
    : providerId === "kimi" ? "Kimi API Key"
    : (providerId === "qoder" || providerId === "qoder-cn") ? "PAT"
    : "API Key";
  const thinkingConfig = AI_PROVIDERS[providerId]?.thinkingConfig || THINKING_CONFIG.extended;
  const showThinkingControl = !AI_PROVIDERS[providerId]?.serviceKinds
    || AI_PROVIDERS[providerId].serviceKinds.includes("llm");
  const levelsForModel = (modelId) => getThinkingLevels(providerId, modelId, providerNode?.baseUrl)
    || (isOpenAICompatible || providerId === "openrouter" ? GATEWAY_EFFORT_LEVELS : null);
  const resolveThinkingSuffix = (modelId) => {
    if (!thinkingMode || thinkingMode === "auto") return null;
    const levels = levelsForModel(modelId);
    return levels && levels.includes(thinkingMode) ? thinkingMode : null;
  };
  const providerStorageAlias = isCompatible ? providerId : providerAlias;
  // Union of levels across this provider's reasoning models — drives the level picker options.
  // Include custom models too (e.g. manually added gpt-5.6-sol → max).
  const providerThinkingLevels = (() => {
    const set = new Set();
    const seen = new Set();
    const addLevels = (modelId) => {
      if (!modelId || seen.has(modelId)) return;
      seen.add(modelId);
      const lv = levelsForModel(modelId);
      if (lv) lv.forEach((level) => set.add(level));
    };
    for (const m of models) addLevels(m.id);
    for (const m of kiloFreeModels) addLevels(m.id);
    for (const entry of customModels) {
      if (entry.providerAlias !== providerStorageAlias) continue;
      if ((entry.kind || entry.type || "llm") !== "llm") continue;
      addLevels(entry.id);
    }
    return set.size ? ["auto", ...[...set]] : null;
  })();
  const providerDisplayAlias = isCompatible
    ? (providerNode?.prefix || providerId)
    : providerAlias;

  const fetchDisabledModels = useCallback(async () => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setDisabledModelIds(data.ids || []);
    } catch (error) {
      console.error("Error fetching disabled models:", error);
    }
  }, [providerStorageAlias]);

  const handleDisableModel = async (modelId) => {
    try {
      const res = await fetch("/api/models/disabled", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerAlias: providerStorageAlias, ids: [modelId] }),
      });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.error("Error disabling model:", error);
    }
  };

  const handleEnableModel = async (modelId) => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}&id=${encodeURIComponent(modelId)}`, { method: "DELETE" });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.error("Error enabling model:", error);
    }
  };

  const handleDisableAll = async (ids) => {
    if (!ids.length) return;
    setConfirmState({
      title: "Disable All Models",
      message: `Disable all ${ids.length} model(s)?`,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch("/api/models/disabled", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ providerAlias: providerStorageAlias, ids }),
          });
          if (res.ok) await fetchDisabledModels();
        } catch (error) {
          console.error("Error disabling all models:", error);
        }
      }
    });
  };

  const handleEnableAll = async () => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { method: "DELETE" });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.error("Error enabling all models:", error);
    }
  };

  // Define callbacks BEFORE the useEffect that uses them
  const fetchAliases = useCallback(async () => {
    try {
      const res = await fetch("/api/models/alias");
      const data = await res.json();
      if (res.ok) {
        setModelAliases(data.aliases || {});
      }
    } catch (error) {
      console.error("Error fetching aliases:", error);
    }
  }, []);

  const fetchCustomModels = useCallback(async () => {
    try {
      const res = await fetch("/api/models/custom", { cache: "no-store" });
      const data = await res.json();
      if (res.ok) {
        setCustomModels(data.models || []);
      }
    } catch (error) {
      console.error("Error fetching custom models:", error);
    }
  }, []);

  // Fetch free models from Kilo API for kilocode provider
  useEffect(() => {
    if (providerId !== "kilocode") return;
    fetch("/api/providers/kilo/free-models")
      .then((res) => res.json())
      .then((data) => { if (data.models?.length) setKiloFreeModels(data.models); })
      .catch(() => {});
  }, [providerId]);

  const fetchConnections = useCallback(async () => {
    try {
      const [connectionsRes, nodesRes, proxyPoolsRes, settingsRes] = await Promise.all([
        fetch("/api/providers", { cache: "no-store" }),
        fetch("/api/provider-nodes", { cache: "no-store" }),
        fetch("/api/proxy-pools?isActive=true", { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
      ]);
      const connectionsData = await connectionsRes.json();
      const nodesData = await nodesRes.json();
      const proxyPoolsData = await proxyPoolsRes.json();
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      if (connectionsRes.ok) {
        const filtered = (connectionsData.connections || []).filter(c => c.provider === providerId);
        setConnections(filtered);
      }
      if (proxyPoolsRes.ok) {
        setProxyPools(proxyPoolsData.proxyPools || []);
      }
      // Load per-provider strategy override
      const override = (settingsData.providerStrategies || {})[providerId] || {};
      setProviderStrategy(override.fallbackStrategy || null);
      setProviderStickyLimit(override.stickyRoundRobinLimit != null ? String(override.stickyRoundRobinLimit) : "1");
      // Load per-provider thinking config
      const thinkingCfg = (settingsData.providerThinking || {})[providerId] || {};
      setThinkingMode(thinkingCfg.mode || "auto");
      const autoPingSettingsKey = AUTO_PING_SETTINGS_KEYS[providerId];
      const apCfg = autoPingSettingsKey ? settingsData[autoPingSettingsKey] || {} : {};
      setAutoPing({ enabled: apCfg.enabled === true, connections: apCfg.connections || {}, schedules: apCfg.schedules || {} });
      if (nodesRes.ok) {
        let node = (nodesData.nodes || []).find((entry) => entry.id === providerId) || null;

        // Newly created compatible nodes can be briefly unavailable on one worker.
        // Retry a few times before showing "Provider not found".
        if (!node && isCompatible) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            const retryRes = await fetch("/api/provider-nodes", { cache: "no-store" });
            if (!retryRes.ok) continue;
            const retryData = await retryRes.json();
            node = (retryData.nodes || []).find((entry) => entry.id === providerId) || null;
            if (node) break;
          }
        }

        setProviderNode(node);
      }
    } catch (error) {
      console.error("Error fetching connections:", error);
    } finally {
      setLoading(false);
    }
  }, [providerId, isCompatible]);

  const handleUpdateNode = async (formData) => {
    try {
      const res = await fetch(`/api/provider-nodes/${providerId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (res.ok) {
        setProviderNode(data.node);
        await fetchConnections();
        setShowEditNodeModal(false);
      }
    } catch (error) {
      console.error("Error updating provider node:", error);
    }
  };

  const saveProviderStrategy = async (strategy, stickyLimit) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerStrategies || {};

      // Build override: null strategy means remove override, use global
      const override = {};
      if (strategy) override.fallbackStrategy = strategy;
      if (strategy === "round-robin" && stickyLimit !== "") {
        override.stickyRoundRobinLimit = Number(stickyLimit) || 3;
      }

      const updated = { ...current };
      if (Object.keys(override).length === 0) {
        delete updated[providerId];
      } else {
        updated[providerId] = override;
      }

      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerStrategies: updated }),
      });
    } catch (error) {
      console.error("Error saving provider strategy:", error);
    }
  };

  const handleRoundRobinToggle = (enabled) => {
    const strategy = enabled ? "round-robin" : null;
    const sticky = enabled ? (providerStickyLimit || "1") : providerStickyLimit;
    if (enabled && !providerStickyLimit) setProviderStickyLimit("1");
    setProviderStrategy(strategy);
    saveProviderStrategy(strategy, sticky);
  };

  const handleStickyLimitChange = (value) => {
    setProviderStickyLimit(value);
    saveProviderStrategy("round-robin", value);
  };

  const handleThinkingModeChange = async (mode) => {
    if (savingThinking) return;
    setSavingThinking(true);
    setThinkingMode(mode);
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      if (!settingsRes.ok) throw new Error();
      const settingsData = await settingsRes.json();
      const updated = { ...settingsData.providerThinking };
      if (!mode || mode === "auto") delete updated[providerId];
      else updated[providerId] = { mode };
      const saved = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerThinking: updated }),
      });
      if (!saved.ok) throw new Error();
    } catch {
      setThinkingMode(thinkingMode);
      notify.error("Could not save thinking settings. Please try again.");
    } finally {
      setSavingThinking(false);
    }
  };

  const saveAutoPing = async (next) => {
    const autoPingSettingsKey = AUTO_PING_SETTINGS_KEYS[providerId];
    if (!autoPingSettingsKey) return;

    setAutoPing(next);
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [autoPingSettingsKey]: next }),
      });
    } catch (error) {
      console.error("Error saving auto-ping config:", error);
    }
  };

  const handleSaveAutoPing = (connectionId, { reactive, schedule }) => {
    saveAutoPing({
      ...autoPing,
      connections: { ...autoPing.connections, [connectionId]: reactive },
      schedules: { ...autoPing.schedules, [connectionId]: schedule },
    });
  };

  const handleSaveUsageLimits = async (connection, usageCaps) => {
    try {
      const res = await fetch(`/api/providers/${connection.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerSpecificData: { usageCaps } }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: data?.error || "Failed to save usage limits" };
      }
      const savedCaps = data?.connection?.providerSpecificData?.usageCaps || usageCaps;
      setConnections(prev => prev.map(c =>
        c.id === connection.id
          ? { ...c, providerSpecificData: { ...c.providerSpecificData, usageCaps: savedCaps } }
          : c
      ));
      return { ok: true };
    } catch (error) {
      console.error("Error updating usage limits:", error);
      return { ok: false, error: "Failed to save usage limits" };
    }
  };

  useEffect(() => {
    fetchConnections();
    fetchAliases();
    fetchCustomModels();
    fetchDisabledModels();
  }, [fetchConnections, fetchAliases, fetchCustomModels, fetchDisabledModels]);

  // Live per-connection catalogs (cursor, zed): the static registry carries
  // no usable list, so resolve from the active connection. Fires only when
  // the provider id or connection list changes — no polling, no loop.
  // Cursor path is statement-identical to before; zed adds error surfacing.
  useEffect(() => {
    const isLiveCatalog = LIVE_MODEL_CATALOG_PROVIDERS.has(providerId);
    if (!isLiveCatalog) {
      setLiveModels([]);
      return;
    }

    const connection = connections.find((item) => item.isActive !== false);
    if (!connection?.id) {
      setLiveModels([]);
      if (providerId === "zed") setLiveModelsError(null);
      return;
    }

    let cancelled = false;
    if (providerId === "zed") setLiveModelsError(null);
    fetch(`/api/providers/${connection.id}/models`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, data: await res.json().catch(() => null) }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (ok && Array.isArray(data?.models) && data.models.length > 0) {
          setLiveModels(data.models);
          if (providerId === "zed" && data?.warning) setLiveModelsError(data.warning);
          return;
        }
        if (providerId === "zed") {
          setLiveModels([]);
          setLiveModelsError(data?.warning || data?.error || "Zed returned no live models.");
        }
      })
      .catch(() => {
        if (!cancelled && providerId === "zed") {
          setLiveModels([]);
          setLiveModelsError("Failed to reach the Zed model catalog.");
        }
      });

    return () => { cancelled = true; };
  }, [providerId, connections]);

  // Fetch suggested models from provider's public API (if configured)
  useEffect(() => {
    const fetcher = (OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId])?.modelsFetcher;
    if (!fetcher) return;
    fetchSuggestedModels(fetcher).then(setSuggestedModels);
  }, [providerId]);

  const handleSetAlias = async (modelId, alias, providerAliasOverride = providerAlias) => {
    const fullModel = `${providerAliasOverride}/${modelId}`;
    try {
      const res = await fetch("/api/models/alias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: fullModel, alias }),
      });
      if (res.ok) {
        await fetchAliases();
      } else {
        const data = await res.json();
        notify.error(data.error || "Failed to set alias");
      }
    } catch (error) {
      console.error("Error setting alias:", error);
    }
  };

  const handleDeleteAlias = async (alias) => {
    try {
      const res = await fetch(`/api/models/alias?alias=${encodeURIComponent(alias)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await fetchAliases();
      }
    } catch (error) {
      console.error("Error deleting alias:", error);
    }
  };

  // `transport` pins a realtime STT dispatch marker (shared whitelist
  // STT_TRANSPORT_META); the API only honours it on type "stt" records.
  const handleAddCustomModel = async (modelId, type = "llm", providerAliasOverride = providerStorageAlias, caps, transport) => {
    try {
      const res = await fetch("/api/models/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerAlias: providerAliasOverride, id: modelId, type, ...(caps ? { caps } : {}), ...(transport ? { transport } : {}) }),
      });
      if (res.ok) {
        await fetchCustomModels();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
      } else {
        const data = await res.json();
        notify.error(data.error || "Failed to add custom model");
      }
    } catch (error) {
      console.error("Error adding custom model:", error);
    }
  };

  const handleDeleteCustomModel = async (modelId, type = "llm", providerAliasOverride = providerStorageAlias) => {
    try {
      const params = new URLSearchParams({ providerAlias: providerAliasOverride, id: modelId, type });
      const res = await fetch(`/api/models/custom?${params}`, { method: "DELETE" });
      if (res.ok) {
        await fetchCustomModels();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
      }
    } catch (error) {
      console.error("Error deleting custom model:", error);
    }
  };

  // Fetch Qoder model list and automatically add to available models
  const handleImportQoderModels = async () => {
    if (importingQoderModels) return;
    const activeConnection = connections.find((conn) => conn.isActive !== false);
    if (!activeConnection) {
      notify.error("Please add an active Qoder connection first");
      return;
    }

    setImportingQoderModels(true);
    try {
      const res = await fetch(`/api/providers/${activeConnection.id}/models`);
      const data = await res.json();
      if (!res.ok) {
        notify.error(data.error || "Failed to fetch models");
        return;
      }
      const models = data.models || [];
      if (models.length === 0) {
        notify.error("No models returned");
        return;
      }

      if (providerId === "qoder" || providerId === "qoder-cn") {
        for (const model of models) {
          const id = model.id?.replace(/^(qoder-cn|qoder)\//, "");
          if (!id) continue;
          const saved = await fetch("/api/models/custom", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ providerAlias: providerStorageAlias, id, type: "llm", name: model.name || id }),
          });
          if (!saved.ok) {
            const error = await saved.json();
            throw new Error(error.error || "Failed to save model");
          }
        }
        await fetchCustomModels();
        window.dispatchEvent(new CustomEvent("customModelChanged"));
        notify.success("Successfully updated" + ` ${models.length} ` + "models");
        return;
      }

      let importedCount = 0;
      for (const model of models) {
        const modelId = model.id || model.name;
        if (!modelId) continue;
        
        // Qoder model ID format may be "qoder/auto", "qoder-cn/auto" or "auto",
        // need to remove the provider prefix before storing.
        const cleanModelId = modelId.replace(/^(qoder-cn|qoder)\//, "");
        const alreadyExists = customModels.some(
          (entry) => entry.providerAlias === providerStorageAlias && entry.id === cleanModelId && (entry.kind || entry.type || "llm") === "llm"
        ) || Object.values(modelAliases).includes(`${providerStorageAlias}/${cleanModelId}`);
        if (alreadyExists) {
          continue;
        }

        await handleAddCustomModel(cleanModelId, "llm", providerStorageAlias);
        importedCount += 1;
      }
      
      if (importedCount === 0) {
        notify.info("All models already exist, no new models added");
      } else {
        notify.success("Successfully added" + ` ${importedCount} ` + "models");
      }
    } catch (error) {
      console.error("Error importing Qoder models:", error);
      notify.error("Error fetching models" + ": " + error.message);
    } finally {
      setImportingQoderModels(false);
    }
  };
  // Fetch the live Cline /models catalog and add every model not yet present.
  // Cline and ClinePass share the same catalog endpoint (api.cline.bot/api/v1/models).
  const handleImportClineModels = async () => {
    if (importingClineModels) return;
    const activeConnection = connections.find((conn) => conn.isActive !== false);
    if (!activeConnection) {
      notify.error("Please add an active Cline connection first");
      return;
    }
    setImportingClineModels(true);
    try {
      const res = await fetch(`/api/providers/${activeConnection.id}/models`);
      const data = await res.json();
      if (!res.ok) {
        notify.error(data.error || "Failed to fetch models");
        return;
      }
      const models = data.models || [];
      if (models.length === 0) {
        notify.error("No models returned");
        return;
      }
      let importedCount = 0;
      for (const model of models) {
        const modelId = model.id || model.name;
        if (!modelId) continue;
        const alreadyExists = customModels.some(
          (entry) => entry.providerAlias === providerStorageAlias && entry.id === modelId && (entry.kind || entry.type || "llm") === "llm"
        ) || Object.values(modelAliases).includes(`${providerStorageAlias}/${modelId}`);
        if (alreadyExists) {
          continue;
        }
        await handleAddCustomModel(modelId, "llm", providerStorageAlias);
        importedCount += 1;
      }
      if (importedCount === 0) {
        notify.info("All models already exist, no new models added");
      } else {
        notify.success("Successfully added" + ` ${importedCount} ` + "models");
      }
    } catch (error) {
      console.error("Error importing Cline models:", error);
      notify.error("Error fetching models" + ": " + error.message);
    } finally {
      setImportingClineModels(false);
    }
  };

  const handleRunOneByOneTest = async () => {
    if (oneByOneRunning || connections.length === 0) return;

    const queuedState = Object.fromEntries(
      connections.map((connection) => [connection.id, { state: "queued", error: null }]),
    );

    stopOneByOneRef.current = false;
    setOneByOneRunning(true);
    setOneByOneStopping(false);
    setOneByOneCurrentConnectionId(null);
    setOneByOneResults(queuedState);
    setOneByOneSummary({ total: connections.length, completed: 0, passed: 0, failed: 0, stopped: false });

    let passed = 0;
    let failed = 0;

    try {
      for (let index = 0; index < connections.length; index += 1) {
        if (stopOneByOneRef.current) {
          setOneByOneSummary({
            total: connections.length,
            completed: index,
            passed,
            failed,
            stopped: true,
          });
          break;
        }

        const connection = connections[index];
        setOneByOneCurrentConnectionId(connection.id);
        setOneByOneResults((prev) => ({
          ...prev,
          [connection.id]: { state: "testing", error: null },
        }));

        try {
          const res = await fetch(`/api/providers/${connection.id}/test`, { method: "POST" });
          const data = await res.json();
          const valid = !!data.valid;

          if (valid) {
            passed += 1;
          } else {
            failed += 1;
          }

          setOneByOneResults((prev) => ({
            ...prev,
            [connection.id]: {
              state: valid ? "success" : "failed",
              error: valid ? null : (data.error || null),
            },
          }));
        } catch (error) {
          failed += 1;
          setOneByOneResults((prev) => ({
            ...prev,
            [connection.id]: {
              state: "failed",
              error: error.message || "Test failed",
            },
          }));
        }

        setOneByOneSummary({
          total: connections.length,
          completed: index + 1,
          passed,
          failed,
          stopped: false,
        });

        if (index < connections.length - 1) {
          await sleep(ONE_BY_ONE_DELAY_MS);
        }
      }
    } finally {
      setOneByOneCurrentConnectionId(null);
      setOneByOneRunning(false);
      setOneByOneStopping(false);
      stopOneByOneRef.current = false;
    }
  };

  const handleStopOneByOneTest = () => {
    if (!oneByOneRunning) return;
    stopOneByOneRef.current = true;
    setOneByOneStopping(true);
  };

  const handleDelete = async (id) => {
    setConfirmState({
      title: "Delete Connection",
      message: "Delete this connection?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
          if (res.ok) {
            setConnections(prev => prev.filter(c => c.id !== id));
          }
        } catch (error) {
          console.error("Error deleting connection:", error);
        }
      }
    });
  };

  const handleBulkDelete = () => {
    const count = selectedConnectionIds.length;
    if (count === 0) return;
    setConfirmState({
      title: `Delete ${count} Connection${count > 1 ? "s" : ""}`,
      message: `Delete ${count} connection${count > 1 ? "s" : ""}? This cannot be undone.`,
      onConfirm: async () => {
        setConfirmState(null);
        let failed = 0;
        const idsToDelete = [...selectedConnectionIds];
        for (const id of idsToDelete) {
          try {
            const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
            if (!res.ok) failed += 1;
          } catch (error) {
            console.error("Error deleting connection:", error);
            failed += 1;
          }
        }
        setConnections(prev => prev.filter(c => !idsToDelete.includes(c.id)));
        setSelectedConnectionIds([]);
        if (failed > 0) notify.error(`Deleted ${idsToDelete.length - failed} connection(s), ${failed} failed.`);
      }
    });
  };

  const handleOAuthSuccess = () => {
    fetchConnections();
    setShowOAuthModal(false);
  };

  const handleIFlowCookieSuccess = () => {
    fetchConnections();
    setShowIFlowCookieModal(false);
  };

  const handleSaveApiKey = async (formData) => {
    setAddConnectionError("");
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, ...formData }),
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (res.ok) {
        await fetchConnections();
        setShowAddApiKeyModal(false);
        return;
      }

      setAddConnectionError(data?.error || "Failed to save connection");
    } catch (error) {
      console.error("Error saving connection:", error);
      setAddConnectionError("Failed to save connection");
    }
  };

  const handleUpdateConnection = async (formData) => {
    try {
      const res = await fetch(`/api/providers/${selectedConnection.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        await fetchConnections();
        setShowEditModal(false);
      }
    } catch (error) {
      console.error("Error updating connection:", error);
    }
  };

  const handleUpdateMaxAgents = async (id, maxAgents) => {
    const res = await fetch(`/api/providers/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerSpecificData: { maxAgents } }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    setConnections((prev) => prev.map((c) => (
      c.id === id ? { ...c, providerSpecificData: { ...(c.providerSpecificData || {}), maxAgents } } : c
    )));
  };

  const handleUpdateConnectionStatus = async (id, isActive) => {
    try {
      const res = await fetch(`/api/providers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setConnections(prev => prev.map(c => c.id === id ? { ...c, isActive } : c));
      }
    } catch (error) {
      console.error("Error updating connection status:", error);
    }
  };

  const handleSwapPriority = async (index1, index2) => {
    // Optimistic update state
    const newConnections = [...connections];
    [newConnections[index1], newConnections[index2]] = [newConnections[index2], newConnections[index1]];
    setConnections(newConnections);

    try {
      await Promise.all([
        fetch(`/api/providers/${newConnections[index1].id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority: index1 }),
        }),
        fetch(`/api/providers/${newConnections[index2].id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority: index2 }),
        }),
      ]);
    } catch (error) {
      console.error("Error swapping priority:", error);
      await fetchConnections();
    }
  };

  const selectedConnections = connections.filter((conn) => selectedConnectionIds.includes(conn.id));
  const allSelected = connections.length > 0 && selectedConnectionIds.length === connections.length;

  const toggleSelectConnection = (connectionId) => {
    setSelectedConnectionIds((prev) => (
      prev.includes(connectionId)
        ? prev.filter((id) => id !== connectionId)
        : [...prev, connectionId]
    ));
  };

  const toggleSelectAllConnections = () => {
    const scope = statusFilter !== "all" ? filteredConnections : connections;
    const allScopeSelected = scope.length > 0 && scope.every((conn) => selectedConnectionIds.includes(conn.id));
    if (allScopeSelected) {
      setSelectedConnectionIds((prev) => prev.filter((id) => !scope.some((conn) => conn.id === id)));
      return;
    }
    const newIds = scope.map((conn) => conn.id);
    setSelectedConnectionIds((prev) => [...new Set([...prev, ...newIds])]);
  };

  const clearSelection = () => {
    setSelectedConnectionIds([]);
    setBulkProxyPoolId("__none__");
  };

  useEffect(() => {
    setSelectedConnectionIds((prev) => prev.filter((id) => connections.some((conn) => conn.id === id)));
  }, [connections]);

  const selectedProxySummary = (() => {
    if (selectedConnections.length === 0) return "";
    const poolIds = new Set(selectedConnections.map((conn) => conn.providerSpecificData?.proxyPoolId || "__none__"));
    if (poolIds.size === 1) {
      const onlyId = [...poolIds][0];
      if (onlyId === "__none__") return "All selected currently unbound";
      const pool = proxyPools.find((p) => p.id === onlyId);
      return `All selected currently bound to ${pool?.name || onlyId}`;
    }
    return "Selected connections have mixed proxy bindings";
  })();

  const openBulkProxyModal = () => {
    if (selectedConnections.length === 0) return;
    const uniquePoolIds = [...new Set(selectedConnections.map((conn) => conn.providerSpecificData?.proxyPoolId || "__none__"))];
    setBulkProxyPoolId(uniquePoolIds.length === 1 ? uniquePoolIds[0] : "__none__");
    setShowBulkProxyModal(true);
  };

  const closeBulkProxyModal = () => {
    if (bulkUpdatingProxy) return;
    setShowBulkProxyModal(false);
  };

  const applyProxyAssignments = async (assignments) => {
    setBulkUpdatingProxy(true);
    try {
      let failed = 0;
      for (const { connectionId, proxyPoolId } of assignments) {
        try {
          const res = await fetch(`/api/providers/${connectionId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ proxyPoolId }),
          });
          if (!res.ok) failed += 1;
        } catch (e) {
          console.error("Error applying proxy for", connectionId, e);
          failed += 1;
        }
      }
      if (failed > 0) notify.error(`Updated with ${failed} failed request(s).`);
      await fetchConnections();
      setShowBulkProxyModal(false);
    } finally {
      setBulkUpdatingProxy(false);
    }
  };

  const handleApplySinglePool = (proxyPoolId) => {
    const targets = connections.map((c) => ({ connectionId: c.id, proxyPoolId }));
    return applyProxyAssignments(targets);
  };

  const handleApplyOneToOne = () => {
    const activePools = proxyPools.filter((p) => p.isActive === true);
    if (activePools.length === 0) {
      notify.warning("No active proxy pools available.");
      return;
    }
    const targets = connections.map((c, i) => ({
      connectionId: c.id,
      proxyPoolId: activePools[i % activePools.length].id,
    }));
    return applyProxyAssignments(targets);
  };


  const isSelected = (connectionId) => selectedConnectionIds.includes(connectionId);

  const getEffectiveStatus = (conn) => {
    const isCooldown = Object.entries(conn).some(
      ([k, v]) =>
        k.startsWith("modelLock_") && v && new Date(v).getTime() > Date.now(),
    );
    return conn.testStatus === "unavailable" && !isCooldown
      ? "active"
      : conn.testStatus;
  };

  const filteredConnections = connections.filter((conn) => {
    if (statusFilter === "all") return true;
    const status = getEffectiveStatus(conn);
    if (statusFilter === "active") return status === "active" || status === "success";
    if (statusFilter === "error") return status === "error" || status === "expired" || status === "unavailable";
    if (statusFilter === "disabled") return conn.isActive === false;
    return true;
  });

  const allFilteredSelected = filteredConnections.length > 0 && filteredConnections.every((conn) => selectedConnectionIds.includes(conn.id));

  const comboStatus = useComboStatus(!loading);
  const agentStatusByConnection = useMemo(() => new Map(
    (comboStatus?.accounts || []).map((account) => [account.id, { running: account.running || 0, max: account.max ?? null }]),
  ), [comboStatus]);

  const showProxyColumn = connections.some((conn) => (
    Boolean(conn.providerSpecificData?.proxyPoolId)
    || (conn.providerSpecificData?.connectionProxyEnabled === true && Boolean(conn.providerSpecificData?.connectionProxyUrl))
  ));

  const connectionsList = (
    <div className="max-h-[500px] overflow-auto">
      <table className="ui-table">
        <thead>
          <tr>
            <th className="w-8 pr-0">
              {filteredConnections.length > 0 && (
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAllConnections}
                  className="size-3.5 accent-foreground"
                  aria-label="Select all connections"
                />
              )}
            </th>
            <th>Priority</th>
            <th>Connection</th>
            <th>Status</th>
            <th>Agents</th>
            {showProxyColumn && <th>Proxy</th>}
            <th className="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {filteredConnections.map((conn, index) => (
            <ConnectionRow
              key={conn.id}
              connection={conn}
              proxyPools={proxyPools}
              isOAuth={isOAuth}
              isFirst={index === 0}
              isLast={index === filteredConnections.length - 1}
              selected={isSelected(conn.id)}
              onToggleSelect={toggleSelectConnection}
              agentStatus={agentStatusByConnection.get(conn.id) || null}
              onUpdateMaxAgents={(maxAgents) => handleUpdateMaxAgents(conn.id, maxAgents)}
              showProxyColumn={showProxyColumn}
              onMoveUp={() => handleSwapPriority(index, index - 1)}
              onMoveDown={() => handleSwapPriority(index, index + 1)}
              onToggleActive={(isActive) => handleUpdateConnectionStatus(conn.id, isActive)}
              usageLimits={providerId === "claude" ? {
                isActive: conn.providerSpecificData?.usageCaps?.enabled === true,
                onConfigure: () => setUsageLimitsConnection(conn),
              } : null}
              autoPing={AUTO_PING_SETTINGS_KEYS[providerId] && conn.authType === "oauth" ? {
                isActive: autoPing.connections[conn.id] === true || autoPing.schedules?.[conn.id]?.enabled === true,
                reactiveOn: autoPing.connections[conn.id] === true,
                provider: providerId,
                scheduleOn: autoPing.schedules?.[conn.id]?.enabled === true,
                scheduleSummary: getScheduleSlotLabels(autoPing.schedules?.[conn.id]).join(" / "),
                onConfigure: () => setScheduleConnection(conn),
              } : null}
              onUpdateProxy={async (proxyPoolId) => {
                try {
                  const res = await fetch(`/api/providers/${conn.id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ proxyPoolId: proxyPoolId || null }),
                  });
                  if (res.ok) {
                    setConnections(prev => prev.map(c =>
                      c.id === conn.id
                        ? { ...c, providerSpecificData: { ...c.providerSpecificData, proxyPoolId: proxyPoolId || null } }
                        : c
                    ));
                  }
                } catch (error) {
                  console.error("Error updating proxy:", error);
                  notify.error("Failed to update proxy");
                }
              }}
              onEdit={() => {
                setSelectedConnection(conn);
                setShowEditModal(true);
              }}
              onDelete={() => handleDelete(conn.id)}
              onUsageHours={() => setScheduleHoursConnection(conn)}
              oneByOneStatus={oneByOneResults[conn.id] || null}
            />
          ))}
        </tbody>
      </table>
    </div>
  );


  const bulkActionModal = (
    <Modal
      isOpen={showBulkProxyModal}
      onClose={closeBulkProxyModal}
      title={`Apply Proxy (${connections.length} connections)`}
      size="sm"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col border border-w-10">
          <button
            type="button"
            onClick={handleApplyOneToOne}
            disabled={bulkUpdatingProxy || !proxyPools.some((p) => p.isActive === true)}
            className="flex items-center gap-2 border-b border-w-5 px-3 py-2 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[16px] text-icon">sync_alt</span>
            <span className="text-[13px] text-foreground">One-to-one (rotate)</span>
          </button>
          <button
            type="button"
            onClick={() => handleApplySinglePool(null)}
            disabled={bulkUpdatingProxy}
            className="flex items-center gap-2 border-b border-w-5 px-3 py-2 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[16px] text-icon">link_off</span>
            <span className="text-[13px] text-foreground">None (unbind all)</span>
          </button>
          {proxyPools.map((pool) => (
            <button
              key={pool.id}
              type="button"
              onClick={() => handleApplySinglePool(pool.id)}
              disabled={bulkUpdatingProxy || pool.isActive !== true}
              className="flex items-center gap-2 border-b border-w-5 px-3 py-2 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal last:border-b-0 hover:bg-w-5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[16px] text-icon">lan</span>
              <span className="truncate text-[13px] text-foreground">{pool.name}</span>
              {pool.isActive !== true && (
                <span className="font-mono text-[11px] text-muted">(inactive)</span>
              )}
            </button>
          ))}
        </div>

        {bulkUpdatingProxy && <p className="text-[12px] text-muted">Applying...</p>}

        <Button onClick={closeBulkProxyModal} variant="ghost" fullWidth disabled={bulkUpdatingProxy}>
          Cancel
        </Button>
      </div>
    </Modal>
  );

  const handleTestModel = async (modelId) => {
    if (testingModelIds.has(modelId)) return;
    setTestingModelIds((prev) => new Set(prev).add(modelId));
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerStorageAlias}/${modelId}` }),
      });
      const data = await res.json();
      setModelTestResults((prev) => ({ ...prev, [modelId]: data.ok ? "ok" : "error" }));
      setModelsTestError(data.ok ? "" : (data.error || "Model not reachable"));
    } catch {
      setModelTestResults((prev) => ({ ...prev, [modelId]: "error" }));
      setModelsTestError("Network error");
    } finally {
      setTestingModelIds((prev) => { const n = new Set(prev); n.delete(modelId); return n; });
    }
  };

  const renderModelsSection = () => {
    if (isCompatible) {
      return (
        <CompatibleModelsSection
          resolveThinkingSuffix={resolveThinkingSuffix}
          providerStorageAlias={providerStorageAlias}
          providerDisplayAlias={providerDisplayAlias}
          modelAliases={modelAliases}
          customModels={customModels}
          copied={copied}
          onCopy={copy}
          onSetAlias={handleSetAlias}
          onDeleteAlias={handleDeleteAlias}
          onAddCustomModel={(modelId) => handleAddCustomModel(modelId, "llm", providerStorageAlias)}
          onDeleteCustomModel={(modelId) => handleDeleteCustomModel(modelId, "llm", providerStorageAlias)}
          connections={connections}
          isAnthropic={isAnthropicCompatible}
        />
      );
    }
    const allModels = [
      ...models,
      ...kiloFreeModels.filter((fm) => !models.some((m) => m.id === fm.id)),
    ].filter((m) => { const k = getModelKind(m); return !k || k === "llm"; });
    const disabledSet = new Set(disabledModelIds);
    const displayModels = allModels.filter((m) => !disabledSet.has(m.id));
    const disabledDisplayModels = allModels.filter((m) => disabledSet.has(m.id));
    const customModelRows = getProviderCustomModelRows({
      customModels,
      modelAliases,
      providerAlias: providerStorageAlias,
      builtInModels: models,
      type: "llm",
    });

    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {customModelRows.map((model) => (
            <ModelRow
              key={`${model.source}-${model.fullModel}`}
              model={{ id: model.id, name: model.name }}
              fullModel={`${providerDisplayAlias}/${model.id}`}
              alias={model.alias}
              copied={copied}
              onCopy={copy}
              onSetAlias={() => {}}
              onDeleteAlias={() => {
                if (model.source === "custom") {
                  handleDeleteCustomModel(model.id, "llm", providerStorageAlias);
                } else {
                  handleDeleteAlias(model.alias);
                }
              }}
              testStatus={modelTestResults[model.id]}
              onTest={connections.length > 0 || isFreeNoAuth ? () => handleTestModel(model.id) : undefined}
              isTesting={testingModelIds.has(model.id)}
              isCustom
              isFree={false}
              caps={getCaps(`${providerId}/${model.id}`)}
              thinkingSuffix={resolveThinkingSuffix(model.id)}
            />
          ))}

          {displayModels.map((model) => {
            const fullModel = `${providerStorageAlias}/${model.id}`;
            const oldFormatModel = `${providerId}/${model.id}`;
            const existingAlias = Object.entries(modelAliases).find(
              ([, m]) => m === fullModel || m === oldFormatModel
            )?.[0];
            return (
              <ModelRow
                key={model.id}
                model={model}
                fullModel={`${providerDisplayAlias}/${model.id}`}
                alias={existingAlias}
                copied={copied}
                onCopy={copy}
                onSetAlias={(alias) => handleSetAlias(model.id, alias, providerStorageAlias)}
                onDeleteAlias={() => handleDeleteAlias(existingAlias)}
                testStatus={modelTestResults[model.id]}
                onTest={connections.length > 0 || isFreeNoAuth ? () => handleTestModel(model.id) : undefined}
                isTesting={testingModelIds.has(model.id)}
                isFree={model.isFree}
                onDisable={() => handleDisableModel(model.id)}
                caps={getCaps(`${providerId}/${model.id}`)}
                thinkingSuffix={resolveThinkingSuffix(model.id)}
              />
            );
          })}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon="add" onClick={() => setShowAddCustomModel(true)}>
            Add Model
          </Button>

          {(providerId === "qoder" || providerId === "qoder-cn") && connections.some((conn) => conn.isActive !== false) && (
            <Button
              size="sm"
              variant="secondary"
              icon="download"
              loading={importingQoderModels}
              onClick={handleImportQoderModels}
              disabled={importingQoderModels}
            >
              {importingQoderModels ? "Fetching..." : "Fetch Qoder Models"}
            </Button>
          )}

          {(providerId === "cline" || providerId === "clinepass") && connections.some((conn) => conn.isActive !== false) && (
            <Button
              size="sm"
              variant="secondary"
              icon="download"
              loading={importingClineModels}
              onClick={handleImportClineModels}
              disabled={importingClineModels}
            >
              {importingClineModels ? "Fetching..." : "Import from /models"}
            </Button>
          )}
        </div>

        {suggestedModels.length > 0 && (() => {
          const addedFullModels = new Set([
            ...Object.values(modelAliases),
            ...customModelRows.map((model) => model.fullModel),
          ]);
          const hardcodedIds = new Set(models.map((m) => m.id));
          const notAdded = suggestedModels.filter(
            (m) => !addedFullModels.has(`${providerStorageAlias}/${m.id}`) && !hardcodedIds.has(m.id)
          );
          if (notAdded.length === 0) return null;
          return (
            <div className="flex flex-col gap-2 border-t border-w-8 pt-3">
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// SUGGESTED FREE MODELS (200K+ CONTEXT)</span>
              <div className="flex flex-wrap gap-1.5">
                {notAdded.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={async () => {
                      await handleAddCustomModel(m.id, "llm", providerStorageAlias);
                    }}
                    className="flex items-center gap-1 border border-w-10 bg-surface-2 px-2 py-1 font-mono text-[11px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-w-10"
                    title={`${m.name} - ${(m.contextLength / 1000).toFixed(0)}k ctx`}
                  >
                    <span className="material-symbols-outlined text-[13px] text-icon">add</span>
                    {m.id.split("/").pop()}
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        {disabledDisplayModels.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-w-8 pt-3">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{`// DISABLED MODELS (${disabledDisplayModels.length})`}</span>
            <div className="flex flex-wrap gap-1.5">
              {disabledDisplayModels.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleEnableModel(m.id)}
                  className="flex items-center gap-1 border border-w-10 bg-surface-2 px-2 py-1 font-mono text-[11px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:text-foreground"
                  title="Restore model"
                >
                  <span className="material-symbols-outlined text-[13px]">add</span>
                  {m.id}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-10">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="flex flex-col gap-10">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  if (!providerInfo) {
    return (
      <EmptyState
        icon="error"
        title="Provider not found"
        description="This provider does not exist or has been removed."
        action={<Button href="/dashboard/providers" variant="secondary" size="sm" icon="arrow_back">Back to Providers</Button>}
      />
    );
  }

  const providerTypeLabel = isCompatible
    ? (isAnthropicCompatible ? "Anthropic Compatible provider" : "OpenAI Compatible provider")
    : hasDualAuthModes
      ? "OAuth and API key provider"
      : isOAuth
        ? "OAuth provider"
        : "API key provider";

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <div className="flex flex-col gap-3">
        <Link
          href="/dashboard/providers"
          className="inline-flex w-fit items-center gap-1 text-[12px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
        >
          <span className="material-symbols-outlined text-[16px]">arrow_back</span>
          Back to Providers
        </Link>
        <PageHeader
          title={providerInfo.name}
          description={providerTypeLabel}
        />
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
          <span className="font-mono">
            {connections.length} connection{connections.length === 1 ? "" : "s"}
          </span>
          <span className="font-mono text-faint">{providerId}</span>
          {(providerInfo.notice?.apiKeyUrl || providerInfo.notice?.signupUrl || providerInfo.website) && (
            <a
              href={providerInfo.notice?.apiKeyUrl || providerInfo.notice?.signupUrl || providerInfo.website}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-w-90 hover:text-foreground hover:underline"
            >
              <span className="material-symbols-outlined text-[14px]">open_in_new</span>
              {providerInfo.notice?.apiKeyUrl ? "Get API Key" : "Sign up / Learn more"}
            </a>
          )}
        </div>
      </div>

      {providerInfo.deprecated && (
        <div className="flex items-start gap-2 border border-warning/30 bg-warning-soft px-3 py-2">
          <span className="material-symbols-outlined mt-0.5 shrink-0 text-[16px] text-warning">warning</span>
          <p className="text-[12px] leading-relaxed text-warning">{String(providerInfo.deprecationNotice || "").replace(/^\W+/, "")}</p>
        </div>
      )}

      {providerInfo.notice?.text && !providerInfo.deprecated && (
        <div className="flex flex-col gap-2 border border-w-10 bg-surface px-3 py-2 sm:flex-row sm:items-center">
          <span className="material-symbols-outlined shrink-0 text-[16px] text-icon">info</span>
          <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-label">{providerInfo.notice.text}</p>
          {providerInfo.notice.apiKeyUrl && (
            <a
              href={providerInfo.notice.apiKeyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center justify-center border border-w-10 bg-surface-2 px-2 text-[12px] font-medium text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 sm:shrink-0"
            >
              Get API Key
            </a>
          )}
        </div>
      )}

      {isFreeNoAuth ? (
        <NoAuthProxyCard providerId={providerId} />
      ) : (
        <Card title="CONNECTIONS" padding="none">
          <div className="flex flex-col gap-3 border-b border-w-8 p-3">
            <div className="flex flex-wrap items-center gap-2">
              {connections.length > 0 && proxyPools.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="lan"
                  onClick={() => setShowBulkProxyModal(true)}
                >
                  Apply Proxy
                </Button>
              )}
              {connections.length > 0 && selectedConnectionIds.length > 0 && (
                <Button
                  size="sm"
                  variant="danger"
                  icon="delete"
                  onClick={handleBulkDelete}
                >
                  Delete Selected ({selectedConnectionIds.length})
                </Button>
              )}
              {connections.length > 0 && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="sync"
                    loading={oneByOneRunning}
                    onClick={handleRunOneByOneTest}
                    disabled={oneByOneRunning}
                  >
                    {oneByOneRunning ? "Testing..." : "Test accounts"}
                  </Button>
                  {oneByOneRunning && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="stop"
                      onClick={handleStopOneByOneTest}
                      disabled={oneByOneStopping}
                    >
                      {oneByOneStopping ? "Stopping..." : "Stop"}
                    </Button>
                  )}
                </>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-3">
                {showThinkingControl && thinkingConfig && !providerThinkingLevels && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Thinking</span>
                    <Select
                      aria-label="Thinking mode"
                      title="Default when the client does not specify an effort. API key rules and model suffixes take priority."
                      value={thinkingMode}
                      disabled={savingThinking}
                      onChange={(e) => handleThinkingModeChange(e.target.value)}
                      options={thinkingConfig.options.map((opt) => ({
                        value: opt,
                        label: opt === "auto" ? "Auto (client)" : opt.charAt(0).toUpperCase() + opt.slice(1),
                      }))}
                      className="w-40"
                    />
                    {thinkingMode !== "auto" ? (
                      <Badge variant="warning" size="sm">default</Badge>
                    ) : null}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Round Robin</span>
                  <Toggle
                    size="sm"
                    aria-label="Round robin"
                    checked={providerStrategy === "round-robin"}
                    onChange={handleRoundRobinToggle}
                  />
                  {providerStrategy === "round-robin" && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-muted">Sticky:</span>
                      <input
                        type="number"
                        min={1}
                        value={providerStickyLimit}
                        onChange={(e) => handleStickyLimitChange(e.target.value)}
                        placeholder="1"
                        className="h-7 w-14 border border-w-10 bg-well px-2 font-mono text-[12px] text-foreground hover:border-w-16 focus:border-w-40 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
            {connections.length > 0 && (
              <SegmentedControl
                size="sm"
                options={[
                  { value: "all", label: "All" },
                  { value: "active", label: "Active" },
                  { value: "error", label: "Error" },
                  { value: "disabled", label: "Disabled" },
                ]}
                value={statusFilter}
                onChange={setStatusFilter}
              />
            )}
          </div>
          {connections.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={isOAuth ? "lock" : "key"}
                title="No connections"
                description={hasDualAuthModes
                  ? `Choose ${oauthConnectionLabel} or ${apiKeyConnectionLabel}.`
                  : "Add a connection to start routing requests through this provider."}
              >
                <div className="flex flex-wrap justify-center gap-2">
                  {hasDualAuthModes ? (
                    <>
                      <Button size="sm" icon="lock" variant="secondary" onClick={triggerOAuthConnection}>
                        {oauthConnectionLabel}
                      </Button>
                      <Button size="sm" icon="key" onClick={triggerApiKeyConnection}>
                        {apiKeyConnectionLabel}
                      </Button>
                    </>
                  ) : (
                    <>
                      {!isCompatible && WEB_LOGIN_PROVIDERS.has(providerId) && (
                        <WebLoginButton providerId={providerId} onConnected={fetchConnections} />
                      )}
                      {!isCompatible && MCODE_LEASE_PROVIDERS.has(providerId) && (
                        <MinimaxLeaseButton providerId={providerId} onConnected={fetchConnections} />
                      )}
                      {!isCompatible && providerId === "iflow" && (
                        <Button size="sm" icon="cookie" variant="secondary" onClick={() => setShowIFlowCookieModal(true)}>
                          Cookie
                        </Button>
                      )}
                      {providerId === "codex" && (
                        <Button size="sm" icon="playlist_add" variant="secondary" onClick={() => setShowBulkImportCodex(true)}>
                          {"Bulk Add"}
                        </Button>
                      )}
                      {providerId === "grok-cli" && (
                        <Button size="sm" icon="playlist_add" variant="secondary" onClick={() => setShowBulkImportGrokCli(true)}>
                          {"Bulk Add"}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        icon="add"
                        onClick={triggerAddConnection}
                      >
                        {isCompatible ? "Add API Key" : (providerId === "iflow" ? "OAuth" : "Add Connection")}
                      </Button>
                    </>
                  )}
                </div>
              </EmptyState>
            </div>
          ) : (
            <>
              {oneByOneSummary && (
                <div className="flex flex-wrap items-center gap-3 border-b border-w-8 bg-w-2 px-4 py-2 font-mono text-[11px] text-muted">
                  <span>Total: {oneByOneSummary.total}</span>
                  <span>Completed: {oneByOneSummary.completed}</span>
                  <span>Passed: {oneByOneSummary.passed}</span>
                  <span>Failed: {oneByOneSummary.failed}</span>
                  {oneByOneSummary.stopped && (
                    <Badge variant="warning" size="sm">Stopped</Badge>
                  )}
                  {oneByOneRunning && oneByOneCurrentConnectionId && (
                    <span>Running: {connections.find((conn) => conn.id === oneByOneCurrentConnectionId)?.name || oneByOneCurrentConnectionId}</span>
                  )}
                </div>
              )}
              {filteredConnections.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    icon="filter_alt_off"
                    title="No connections match"
                    description="No connections match the selected status filter."
                  />
                </div>
              ) : (
                connectionsList
              )}
                <div className="flex flex-wrap gap-2 border-t border-w-8 p-3">
                  {selectedConnectionIds.length > 0 && (
                    <Button
                      size="sm"
                      variant="danger"
                      icon="delete"
                      onClick={handleBulkDelete}
                    >
                      Delete Selected ({selectedConnectionIds.length})
                    </Button>
                  )}
                  {WEB_LOGIN_PROVIDERS.has(providerId) && (
                    <WebLoginButton providerId={providerId} onConnected={fetchConnections} />
                  )}
                  {MCODE_LEASE_PROVIDERS.has(providerId) && (
                    <MinimaxLeaseButton providerId={providerId} onConnected={fetchConnections} />
                  )}
                  {providerId === "iflow" && (
                    <Button
                      size="sm"
                      icon="cookie"
                      variant="secondary"
                      onClick={() => setShowIFlowCookieModal(true)}
                      title="Add connection using browser cookie"
                    >
                      Cookie
                    </Button>
                  )}
                  {providerId === "codex" && (
                    <Button
                      size="sm"
                      icon="playlist_add"
                      variant="secondary"
                      onClick={() => setShowBulkImportCodex(true)}
                      title={"Bulk import codex accounts from JSON"}
                    >
                      {"Bulk Add"}
                    </Button>
                  )}
                  {providerId === "grok-cli" && (
                    <Button
                      size="sm"
                      icon="playlist_add"
                      variant="secondary"
                      onClick={() => setShowBulkImportGrokCli(true)}
                      title={"Bulk import Grok CLI accounts from JSON"}
                    >
                      {"Bulk Add"}
                    </Button>
                  )}
                  {hasDualAuthModes ? (
                    <>
                      <Button
                        size="sm"
                        icon="lock"
                        variant="secondary"
                        onClick={triggerOAuthConnection}
                      >
                        {oauthConnectionLabel}
                      </Button>
                      <Button
                        size="sm"
                        icon="key"
                        onClick={triggerApiKeyConnection}
                      >
                        {apiKeyConnectionLabel}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      icon="add"
                      onClick={triggerAddConnection}
                    >
                      {isCompatible ? "Add API Key" : (providerId === "iflow" ? "OAuth" : "Add Connection")}
                    </Button>
                  )}
                </div>
            </>
          )}
        </Card>
      )}

      <AgentLimitsCard
        key={providerId}
        providerId={providerId}
        modelOptions={buildModelOptions([
          ...(isCompatible ? [] : [...models, ...kiloFreeModels]),
          ...getProviderCustomModelRows({
            customModels,
            modelAliases,
            providerAlias: providerStorageAlias,
            builtInModels: isCompatible ? [] : models,
            type: null,
          }),
        ])}
        modelPrefixes={[providerStorageAlias, providerDisplayAlias, providerId]}
      />

      <Card title="MODELS" padding="md">
        {(!isCompatible || providerThinkingLevels) && (
          <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-w-8 pb-3">
            {(() => {
            const allIds = [
              ...models,
              ...kiloFreeModels.filter((fm) => !models.some((m) => m.id === fm.id)),
            ].filter((m) => { const k = getModelKind(m); return !k || k === "llm"; }).map((m) => m.id);
            const activeIds = allIds.filter((id) => !disabledModelIds.includes(id));
            return (
              <div className="flex flex-wrap items-center gap-2">
                {providerThinkingLevels && (
                  <Select
                    aria-label="Thinking level"
                    title="Default when the client does not specify an effort. Copied model names include an explicit (level) suffix where supported."
                    value={thinkingMode}
                    disabled={savingThinking}
                    onChange={(e) => handleThinkingModeChange(e.target.value)}
                    options={providerThinkingLevels.map((opt) => ({
                      value: opt,
                      label: `Thinking: ${opt.charAt(0).toUpperCase() + opt.slice(1)}`,
                    }))}
                    className="w-40"
                  />
                )}
                {!isCompatible && disabledModelIds.length > 0 && (
                  <Button size="sm" variant="secondary" icon="restart_alt" onClick={handleEnableAll}>
                    Active All
                  </Button>
                )}
                {!isCompatible && activeIds.length > 0 && (
                  <Button size="sm" variant="secondary" icon="block" onClick={() => handleDisableAll(activeIds)}>
                    Disable All
                  </Button>
                )}
              </div>
            );
            })()}
          </div>
        )}
        {!!modelsTestError && (
          <div className="mb-3 flex flex-col gap-2 border border-danger/30 bg-danger-soft px-3 py-2">
            <p className="text-[12px] text-danger break-words">{modelsTestError}</p>
            {/RegionError|hosted in China|regionNotAllowed/i.test(modelsTestError) && (() => {
              const str = typeof modelsTestError === "string" ? modelsTestError : JSON.stringify(modelsTestError);
              const linkMatch = str.match(/https:\/\/opencode\.ai\/workspace\/[^\s"')]+/);
              const wrkMatch = str.match(/wrk_[0-9A-Za-z]+/);
              const targetUrl = linkMatch
                ? (linkMatch[0].endsWith("/go") ? linkMatch[0] : `${linkMatch[0]}/go`)
                : wrkMatch
                  ? `https://opencode.ai/workspace/${wrkMatch[0]}/go`
                  : "https://opencode.ai";

              return (
                <a
                  href={targetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex w-fit items-center gap-1 text-[12px] font-medium text-warning hover:underline"
                >
                  <span>Allow China-hosted models</span>
                  <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                </a>
              );
            })()}
          </div>
        )}
        {providerId === "zed" && !!liveModelsError && (
          <div className="mb-3 border border-warning/30 bg-warning-soft px-3 py-2 text-[12px] text-warning break-words">
            {liveModelsError}
          </div>
        )}
        {renderModelsSection()}
      </Card>

      {bulkActionModal}

      {isCompatible && providerNode && (
        <section className="flex flex-col gap-4">
          <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// CONFIG</h2>
          <Card title="Address and format">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="break-all font-mono text-[12px] text-w-70">
                  {isAnthropicCompatible ? "Messages API" : (providerNode.apiType === "responses" ? "Responses API" : "Chat Completions")} - {(providerNode.baseUrl || "").replace(/\/$/, "")}/
                  {isAnthropicCompatible ? "messages" : (providerNode.apiType === "responses" ? "responses" : "chat/completions")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="edit"
                  onClick={() => setShowEditNodeModal(true)}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon="delete"
                  onClick={async () => {
                    setConfirmState({
                      title: "Delete Compatible Node",
                      message: `Delete this ${isAnthropicCompatible ? "Anthropic" : "OpenAI"} Compatible node?`,
                      onConfirm: async () => {
                        setConfirmState(null);
                        try {
                          const res = await fetch(`/api/provider-nodes/${providerId}`, { method: "DELETE" });
                          if (res.ok) {
                            router.push("/dashboard/providers");
                          } else {
                            notify.error("Failed to delete provider node");
                          }
                        } catch (error) {
                          console.error("Error deleting provider node:", error);
                          notify.error("Failed to delete provider node");
                        }
                      }
                    });
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          </Card>
        </section>
      )}
      <CustomConfigCard providerId={providerId} />

      {providerId === "kiro" ? (
        <KiroOAuthWrapper
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "cursor" ? (
        <CursorAuthModal
          isOpen={showOAuthModal}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "zed" ? (
        <ZedAuthModal
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "gitlab" ? (
        <GitLabAuthModal
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : (
        <OAuthModal
          isOpen={showOAuthModal}
          provider={providerId}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      )}

      <XiaomiMimoAuthModal
        isOpen={showXiaomiMimoModal}
        onSuccess={handleOAuthSuccess}
        onClose={() => setShowXiaomiMimoModal(false)}
      />
      {providerId === "iflow" && (
        <IFlowCookieModal
          isOpen={showIFlowCookieModal}
          onSuccess={handleIFlowCookieSuccess}
          onClose={() => setShowIFlowCookieModal(false)}
        />
      )}
      <AddApiKeyModal
        isOpen={showAddApiKeyModal}
        provider={providerId}
        providerName={providerInfo.name}
        isCompatible={isCompatible}
        isAnthropic={isAnthropicCompatible}
        authType={providerInfo?.authType}
        authHint={providerInfo?.authHint}
        website={providerInfo?.website}
        proxyPools={proxyPools}
        error={addConnectionError}
        existingNames={connections.map((c) => c.name).filter(Boolean)}
        onSave={handleSaveApiKey}
        onBulkDone={fetchConnections}
        onClose={() => {
          setAddConnectionError("");
          setShowAddApiKeyModal(false);
        }}
      />
      <EditConnectionModal
        isOpen={showEditModal}
        connection={selectedConnection}
        proxyPools={proxyPools}
        onSave={handleUpdateConnection}
        onClose={() => setShowEditModal(false)}
      />
      {isCompatible && (
        <EditCompatibleNodeModal
          isOpen={showEditNodeModal}
          node={providerNode}
          onSave={handleUpdateNode}
          onClose={() => setShowEditNodeModal(false)}
          isAnthropic={isAnthropicCompatible}
        />
      )}
      {!isCompatible && (
        <AddCustomModelModal
          isOpen={showAddCustomModel}
          providerAlias={providerStorageAlias}
          providerDisplayAlias={providerDisplayAlias}
          onSave={async (modelId, type, caps, transport) => {
            await handleAddCustomModel(modelId, type, providerStorageAlias, caps, transport);
            setShowAddCustomModel(false);
          }}
          onClose={() => setShowAddCustomModel(false)}
        />
      )}

      {providerId === "codex" && (
        <BulkImportCodexModal
          isOpen={showBulkImportCodex}
          onClose={() => setShowBulkImportCodex(false)}
          onSuccess={fetchConnections}
        />
      )}

      {providerId === "grok-cli" && (
        <BulkImportGrokCliModal
          isOpen={showBulkImportGrokCli}
          onClose={() => setShowBulkImportGrokCli(false)}
          onSuccess={fetchConnections}
        />
      )}

      {scheduleConnection && (
        <AutoPingScheduleModal
          isOpen={!!scheduleConnection}
          onClose={() => setScheduleConnection(null)}
          connection={scheduleConnection}
          reactive={autoPing.connections[scheduleConnection.id] === true}
          schedule={autoPing.schedules?.[scheduleConnection.id] || null}
          onSave={(result) => handleSaveAutoPing(scheduleConnection.id, result)}
        />
      )}

      {scheduleHoursConnection && (
        <AccountScheduleModal
          key={scheduleHoursConnection.id}
          isOpen
          onClose={() => setScheduleHoursConnection(null)}
          connection={scheduleHoursConnection}
          onSaved={(saved) => setConnections((prev) => prev.map((c) => (
            c.id === saved.id ? { ...c, usageSchedule: saved.usageSchedule, scheduleState: saved.scheduleState } : c
          )))}
        />
      )}

      {usageLimitsConnection && (
        <UsageLimitsModal
          isOpen={!!usageLimitsConnection}
          onClose={() => setUsageLimitsConnection(null)}
          connection={usageLimitsConnection}
          onSave={(usageCaps) => handleSaveUsageLimits(usageLimitsConnection, usageCaps)}
        />
      )}

      <ConfirmModal
        isOpen={showAgRiskModal}
        onClose={() => setShowAgRiskModal(false)}
        onConfirm={handleAgRiskConfirm}
        title="Risk Notice"
        message={providerInfo?.deprecationNotice}
        confirmText="I Understand, Continue"
        cancelText="Cancel"
        variant="danger"
      />

      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        variant="danger"
      />
    </div>
  );
}

export default function ProviderDetailPage() {
  const role = useDashboardRole();
  if (!role) return <CardSkeleton />;
  return role === "admin" ? <AdminProviderDetail /> : <OperatorProvider />;
}
