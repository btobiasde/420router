"use client";

import { Suspense, useState, useEffect, useCallback, useMemo } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Card, Button, Input, ConfirmModal, Select, Pagination, EmptyState, PageHeader, Skeleton, Toggle, Badge, SegmentedControl } from "@/shared/components/ui";
import CapacityBadges from "@/shared/components/CapacityBadges";
import ComboFormModal from "@/shared/components/ComboFormModal";
import { useNotificationStore } from "@/store/notificationStore";
import useSettingsStore from "@/store/settingsStore";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import useComboStatus, { COMBO_STATUS_URL } from "@/shared/hooks/useComboStatus";
import dynamic from "next/dynamic";
import { fetchJson, primeJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";
import lazyDialog from "@/shared/components/lazyDialog";
import OperatorCombos from "./OperatorCombos";
import useDashboardRole from "@/shared/hooks/useDashboardRole";
import ComboRow, { STRATEGY_OPTIONS } from "./components/ComboRow";
import ModelUpdates from "./components/ModelUpdates";

const ModelSelectModal = lazyDialog(() => import("@/shared/components/ModelSelectModal"));

const ROUTING_URL = "/api/insights?period=7d";
const RoutingPanel = dynamic(() => import("@/app/(dashboard)/dashboard/insights/components/RoutingPanel"), { loading: () => <Skeleton className="h-36 w-full" /> });

const VALID_NAME_REGEX = /^[a-zA-Z0-9_.\-]+$/;

const TABS = [
  { value: "combos", label: "Combos" },
  { value: "rules", label: "Model rules" },
  { value: "adapters", label: "Images and audio" },
];
const TAB_VALUES = TABS.map((tab) => tab.value);

const SelectAllBox = ({ checked, indeterminate, onChange, label }) => (
  <input
    type="checkbox"
    checked={checked}
    ref={(el) => { if (el) el.indeterminate = indeterminate; }}
    onChange={onChange}
    aria-label={label}
    className="size-3.5 accent-foreground"
  />
);

const HEAD_GRID = "md:grid-cols-[16px_minmax(110px,0.55fr)_minmax(0,1.6fr)_176px_196px_104px]";

const CAPACITY_ADAPTER_CAPS = [
  { key: "vision", label: "Vision", icon: "visibility", desc: "images (png, jpg, webp)" },
  { key: "audioInput", label: "Audio", icon: "graphic_eq", desc: "audio input" },
];
const DEFAULT_FALLBACK_MODEL = "oc/mimo-v2.6-flash-free";
const EMPTY_CAP_ENTRY = { enabled: true, roundRobin: false, models: [] };
const EMPTY_CAPACITY_ADAPTER = {
  vision: { ...EMPTY_CAP_ENTRY },
  pdf: { ...EMPTY_CAP_ENTRY },
  audioInput: { ...EMPTY_CAP_ENTRY },
  videoInput: { ...EMPTY_CAP_ENTRY },
};
const upgradeLegacyModel = (m) => (m === "oc/mimo-v2.5-free" ? DEFAULT_FALLBACK_MODEL : m);

function normalizeCapEntry(entry) {
  if (Array.isArray(entry)) {
    return { enabled: true, roundRobin: false, models: entry.map((e) => upgradeLegacyModel(e?.model || e)).filter(Boolean) };
  }
  if (entry && typeof entry === "object") {
    return {
      enabled: entry.enabled !== false,
      roundRobin: !!entry.roundRobin,
      models: Array.isArray(entry.models) ? entry.models.map(upgradeLegacyModel).filter(Boolean) : [],
    };
  }
  return { ...EMPTY_CAP_ENTRY };
}

const UPGRADES_URL = "/api/combos/upgrades";
const COMBOS_TEXT = "One name for your tools, several accounts behind it. When one is full or fails, the next one takes over.";
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6];
const EXTRAS_WAIT_MS = 600;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isLlmCombo = (combo) => !combo.kind || combo.kind === "llm";

async function loadUpgradeItems() {
  try {
    const res = await fetch(UPGRADES_URL);
    if (!res.ok) return [];
    const json = await res.json().catch(() => null);
    primeJson(UPGRADES_URL, json);
    return Array.isArray(json?.data?.items) ? json.data.items : [];
  } catch {
    return [];
  }
}

function CombosSkeleton({ header }) {
  return (
    <div className="flex min-w-0 flex-col gap-6" role="status" aria-busy="true" aria-label="Loading combos">
      {header || (
        <PageHeader title="Combos" description={COMBOS_TEXT}>
          <Skeleton className="h-8 w-72 max-w-full" />
        </PageHeader>
      )}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Skeleton className="h-8 w-full sm:w-56" />
          <Skeleton className="h-7 w-56 max-w-full" />
        </div>
        <div className="flex flex-col divide-y divide-w-5 border border-w-10 bg-background">
          <div className="h-9 bg-w-5" />
          {SKELETON_ROWS.map((i) => (
            <div key={i} className="flex items-center gap-6 px-4 py-4">
              <div className="flex flex-col gap-2"><Skeleton className="h-3.5 w-28" /><Skeleton className="h-3 w-20" /></div>
              <div className="hidden flex-1 flex-col gap-2 md:flex"><Skeleton className="h-3 w-2/3" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-3 w-3/5" /></div>
              <Skeleton className="ml-auto h-7 w-28" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AdminCombos() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const rawTab = searchParams.get("tab");
  const activeTab = TAB_VALUES.includes(rawTab) ? rawTab : "combos";
  const [usageFilter, setUsageFilter] = useState("all");
  const peek = usePeekJson();
  const [cachedCombos] = useState(() => peek("/api/combos")?.combos);
  const [combos, setCombos] = useState(() => (cachedCombos || []).filter(isLlmCombo));
  const [loading, setLoading] = useState(!cachedCombos);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCombo, setEditingCombo] = useState(null);
  const [activeProviders, setActiveProviders] = useState(() => (peek("/api/providers")?.connections || []).filter((c) => c.isActive !== false));
  const [comboStrategies, setComboStrategies] = useState(() => useSettingsStore.getState().settings?.comboStrategies || {});
  const [capacityAdapter, setCapacityAdapter] = useState(EMPTY_CAPACITY_ADAPTER);
  const { getCaps } = useModelCaps();
  const status = useComboStatus();
  const [confirmState, setConfirmState] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const wantedCombo = searchParams.get("q") || "";
  const [searchQuery, setSearchQuery] = useState(wantedCombo);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [routingData, setRoutingData] = useState(() => peek(ROUTING_URL)?.data ?? null);
  const [routingLoading, setRoutingLoading] = useState(true);
  const [routingError, setRoutingError] = useState("");
  const [upgrades, setUpgrades] = useState(() => peek(UPGRADES_URL)?.data?.items || []);
  const [busyKey, setBusyKey] = useState("");
  const { copied, copy } = useCopyToClipboard();
  const notify = useNotificationStore();

  useEffect(() => {
    fetchData();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (wantedCombo) setSearchQuery(wantedCombo);
  }, [wantedCombo]);

  const loadRouting = useCallback(async () => {
    setRoutingLoading(true);
    setRoutingError("");
    try {
      const res = await fetch(ROUTING_URL);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to load routing rules");
      primeJson(ROUTING_URL, json);
      setRoutingData(json.data);
    } catch (e) {
      setRoutingError(e.message || "Failed to load routing rules");
    } finally {
      setRoutingLoading(false);
    }
  }, []);

  useEffect(() => {
    const alive = new Set(combos.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => alive.has(id)));
  }, [combos]);

  const selectedCombos = combos.filter((c) => selectedIds.includes(c.id));
  const someSelected = selectedIds.length > 0;

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const comboTraffic = useMemo(() => {
    const out = {};
    for (const r of routingData?.rewrites || []) {
      if (r.source !== "combo" || !r.requested) continue;
      out[r.requested] = (out[r.requested] || 0) + (Number(r.requests) || 0);
    }
    return out;
  }, [routingData]);

  const runningByCombo = useMemo(() => {
    const out = {};
    for (const [name, data] of Object.entries(status?.spread || {})) {
      out[name] = (data?.agents || []).filter((agent) => agent.running > 0).length;
    }
    return out;
  }, [status]);

  const inUse = useCallback(
    (combo) => (runningByCombo[combo.name] || 0) > 0 || (comboTraffic[combo.name] || 0) > 0,
    [runningByCombo, comboTraffic]
  );

  const filterCounts = useMemo(() => {
    let used = 0;
    for (const combo of combos) if (inUse(combo)) used += 1;
    return { all: combos.length, used, unused: combos.length - used };
  }, [combos, inUse]);

  const filteredCombos = useMemo(() => {
    const list = combos.filter((c) => {
      if (usageFilter === "used" && !inUse(c)) return false;
      if (usageFilter === "unused" && inUse(c)) return false;
      if (!normalizedQuery) return true;
      if (String(c.name || "").toLowerCase().includes(normalizedQuery)) return true;
      return (c.models || []).some((m) => String(m).toLowerCase().includes(normalizedQuery));
    });
    return list.sort((a, b) => {
      const runDiff = (runningByCombo[b.name] || 0) - (runningByCombo[a.name] || 0);
      if (runDiff !== 0) return runDiff;
      const trafficDiff = (comboTraffic[b.name] || 0) - (comboTraffic[a.name] || 0);
      if (trafficDiff !== 0) return trafficDiff;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  }, [combos, normalizedQuery, usageFilter, inUse, runningByCombo, comboTraffic]);

  const totalPages = Math.max(1, Math.ceil(filteredCombos.length / pageSize));
  const activePage = Math.min(page, totalPages);
  const paginatedCombos = useMemo(
    () => filteredCombos.slice((activePage - 1) * pageSize, activePage * pageSize),
    [filteredCombos, activePage, pageSize]
  );

  useEffect(() => {
    setPage(1);
  }, [searchQuery, usageFilter]);

  useEffect(() => {
    setPage((current) => Math.min(current, Math.max(1, Math.ceil(filteredCombos.length / pageSize))));
  }, [filteredCombos.length, pageSize]);

  const allSelected = filteredCombos.length > 0 && filteredCombos.every((c) => selectedIds.includes(c.id));

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    ));
  };

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? [] : filteredCombos.map((c) => c.id));
  };

  const clearSelection = () => setSelectedIds([]);

  const fetchData = async () => {
    try {
      const upgradesLoaded = loadUpgradeItems().then(setUpgrades);
      const [combosRes, providersRes, settingsRes] = await Promise.all([
        fetch("/api/combos"),
        fetch("/api/providers"),
        fetch("/api/settings"),
        Promise.race([Promise.all([upgradesLoaded, fetchJson(COMBO_STATUS_URL), loadRouting()]), wait(EXTRAS_WAIT_MS)]),
      ]);
      const combosData = await combosRes.json();
      const providersData = await providersRes.json();
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};

      if (combosRes.ok) {
        primeJson("/api/combos", combosData);
        setCombos((combosData.combos || []).filter(isLlmCombo));
      }
      if (providersRes.ok) {
        primeJson("/api/providers", providersData);
        setActiveProviders((providersData.connections || []).filter((c) => c.isActive !== false));
      }
      setComboStrategies(settingsData.comboStrategies || {});
      const rawAdapter = settingsData.capacityAdapter || {};
      const normalized = {};
      for (const cap of CAPACITY_ADAPTER_CAPS) {
        normalized[cap.key] = normalizeCapEntry(rawAdapter[cap.key]);
      }
      setCapacityAdapter(normalized);
    } catch (error) {
      console.error("Error fetching data:", error);
      notify.error("Failed to load combos");
    } finally {
      setLoading(false);
    }
  };

  const applyUpgrade = async (item) => {
    setBusyKey(item.key);
    try {
      let res;
      if (item.scope === "alias") {
        res = await fetch("/api/models/alias", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ alias: item.alias, model: item.suggested }),
        });
      } else {
        const combo = combos.find((c) => c.id === item.comboId);
        if (!combo || combo.models?.[item.index] !== item.model) {
          await fetchData();
          return;
        }
        const models = combo.models.map((m, i) => (i === item.index ? item.suggested : m));
        res = await fetch(`/api/combos/${item.comboId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: combo.name, models }),
        });
      }
      if (!res.ok) {
        notify.error("Failed to apply model update");
        return;
      }
      await fetchData();
    } catch (error) {
      console.error("Error applying model update:", error);
      notify.error("Failed to apply model update");
    } finally {
      setBusyKey("");
    }
  };

  const ignoreUpgrade = async (item, ignored) => {
    try {
      const res = await fetch("/api/combos/upgrades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: item.key, ignored }),
      });
      if (!res.ok) {
        notify.error("Failed to update model update suggestion");
        return;
      }
      setUpgrades((prev) => prev.map((u) => (u.key === item.key ? { ...u, ignored } : u)));
    } catch (error) {
      console.error("Error updating model update suggestion:", error);
      notify.error("Failed to update model update suggestion");
    }
  };

  const handleSetCapacityAdapter = async (next) => {
    setCapacityAdapter(next);
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capacityAdapter: next }),
      });
    } catch (error) {
      console.error("Error updating capacity adapter:", error);
      notify.error("Failed to update capacity adapter");
    }
  };

  const handleCreate = async (data) => {
    try {
      const res = await fetch("/api/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        await fetchData();
        setShowCreateModal(false);
      } else {
        const err = await res.json();
        notify.error(err.error || "Failed to create combo");
      }
    } catch (error) {
      console.error("Error creating combo:", error);
      notify.error("Failed to create combo");
    }
  };

  const handleUpdate = async (id, data) => {
    try {
      const res = await fetch(`/api/combos/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        await fetchData();
        setEditingCombo(null);
      } else {
        const err = await res.json();
        notify.error(err.error || "Failed to update combo");
      }
    } catch (error) {
      console.error("Error updating combo:", error);
      notify.error("Failed to update combo");
    }
  };

  const pruneStrategiesForNames = (names, base = comboStrategies) => {
    const updated = { ...base };
    for (const name of names) delete updated[name];
    return updated;
  };

  const persistComboStrategies = async (updated) => {
    await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comboStrategies: updated }),
    });
    setComboStrategies(updated);
  };

  const handleDelete = async (id) => {
    const combo = combos.find((c) => c.id === id);
    setConfirmState({
      title: "Delete Combo",
      message: combo ? `Delete combo "${combo.name}"?` : "Delete this combo?",
      onConfirm: async () => {
        setConfirmState((prev) => prev ? { ...prev, loading: true } : null);
        try {
          const res = await fetch(`/api/combos/${id}`, { method: "DELETE" });
          if (res.ok) {
            if (combo?.name) {
              await persistComboStrategies(pruneStrategiesForNames([combo.name]));
            }
            setCombos((prev) => prev.filter((c) => c.id !== id));
            setSelectedIds((prev) => prev.filter((x) => x !== id));
          }
          setConfirmState(null);
        } catch (error) {
          console.error("Error deleting combo:", error);
          notify.error("Failed to delete combo");
          setConfirmState((prev) => prev ? { ...prev, loading: false } : null);
        }
      }
    });
  };

  const handleBulkDelete = () => {
    if (selectedCombos.length === 0) return;
    const count = selectedCombos.length;
    setConfirmState({
      title: "Delete Selected Combos",
      message: `Delete ${count} selected combo${count === 1 ? "" : "s"}? This cannot be undone.`,
      confirmText: "Delete",
      variant: "danger",
      onConfirm: async () => {
        setConfirmState((prev) => prev ? { ...prev, loading: true } : null);
        setBulkBusy(true);
        try {
          const ids = selectedCombos.map((c) => c.id);
          const names = selectedCombos.map((c) => c.name);
          const results = await Promise.all(
            ids.map((id) => fetch(`/api/combos/${id}`, { method: "DELETE" }))
          );
          const failed = results.filter((r) => !r.ok).length;
          await persistComboStrategies(pruneStrategiesForNames(names));
          setCombos((prev) => prev.filter((c) => !ids.includes(c.id)));
          clearSelection();
          setConfirmState(null);
          if (failed > 0) notify.warning(`Deleted with ${failed} failure${failed === 1 ? "" : "s"}.`);
        } catch (error) {
          console.error("Error bulk deleting combos:", error);
          notify.error("Failed to delete selected combos");
          setConfirmState((prev) => prev ? { ...prev, loading: false } : null);
        } finally {
          setBulkBusy(false);
        }
      },
    });
  };

  const handleSetComboStrategy = async (comboName, patch) => {
    try {
      const updated = { ...comboStrategies };
      const next = { ...(updated[comboName] || {}), ...patch };
      if (!next.fallbackStrategy || next.fallbackStrategy === "fallback") {
        if (next.fast) updated[comboName] = { fast: true };
        else delete updated[comboName];
      } else {
        updated[comboName] = next;
      }

      await persistComboStrategies(updated);
    } catch (error) {
      console.error("Error updating combo strategy:", error);
      notify.error("Failed to update combo strategy");
    }
  };

  const handleBulkSetStrategy = async (strategy) => {
    if (selectedCombos.length === 0 || !strategy) return;
    setBulkBusy(true);
    try {
      const updated = { ...comboStrategies };
      for (const combo of selectedCombos) {
        if (!strategy || strategy === "fallback") {
          if (updated[combo.name]?.fast) updated[combo.name] = { fast: true };
          else delete updated[combo.name];
        } else {
          updated[combo.name] = {
            ...(updated[combo.name] || {}),
            fallbackStrategy: strategy,
          };
        }
      }
      await persistComboStrategies(updated);
    } catch (error) {
      console.error("Error bulk updating combo strategy:", error);
      notify.error("Failed to update strategy for selected combos");
    } finally {
      setBulkBusy(false);
    }
  };

  const header = (
    <PageHeader
      title="Combos"
      description={COMBOS_TEXT}
      count={loading ? undefined : combos.length}
      actions={
        <Button icon="add" onClick={() => setShowCreateModal(true)} className="whitespace-nowrap">
          New combo
        </Button>
      }
    >
      <SegmentedControl options={TABS} value={activeTab} onChange={(value) => {
        if (value === activeTab) return;
        const params = new URLSearchParams(searchParams);
        if (value === "combos") params.delete("tab");
        else params.set("tab", value);
        const query = params.toString();
        router.replace(query ? `/dashboard/combos?${query}` : "/dashboard/combos", { scroll: false });
      }} className="self-start" />
    </PageHeader>
  );

  if (loading) return <CombosSkeleton header={header} />;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header}

      {activeTab === "combos" && (
        <div className="flex min-w-0 flex-col gap-4">
          {combos.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  icon="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search combos..."
                  aria-label="Search combos"
                  className="w-full sm:w-56"
                />
                <SegmentedControl
                  options={[
                    { value: "all", label: `All ${filterCounts.all}` },
                    { value: "used", label: `In use ${filterCounts.used}` },
                    { value: "unused", label: `Unused ${filterCounts.unused}` },
                  ]}
                  value={usageFilter}
                  onChange={setUsageFilter}
                  size="sm"
                  className="self-start"
                />
              </div>
              {normalizedQuery && (
                <span className="text-xs text-muted">
                  {filteredCombos.length} of {combos.length} shown
                </span>
              )}
            </div>
          )}

          <ModelUpdates items={upgrades} busyKey={busyKey} onApply={applyUpgrade} onIgnore={ignoreUpgrade} />

          {combos.length === 0 ? (
            <EmptyState
              icon="layers"
              title="No combos"
              description="Chain models with fallback, auto spread, round-robin, or fusion."
              action={<Button icon="add" onClick={() => setShowCreateModal(true)}>Create Combo</Button>}
            />
          ) : (
            <div className="flex flex-col gap-4">
              {someSelected && (
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border border-w-10 bg-w-5 px-4 py-2">
                  <span className="text-xs text-muted">{selectedIds.length} selected</span>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <div className="w-full min-w-[160px] sm:w-[180px]">
                      <Select
                        options={STRATEGY_OPTIONS}
                        value=""
                        placeholder="Set strategy"
                        aria-label="Set strategy for selected combos"
                        disabled={bulkBusy}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v) handleBulkSetStrategy(v);
                        }}
                        selectClassName="px-2 text-xs"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="danger"
                      icon="delete"
                      disabled={bulkBusy}
                      loading={bulkBusy}
                      onClick={handleBulkDelete}
                      className="whitespace-nowrap"
                    >
                      Delete ({selectedIds.length})
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={clearSelection}
                      disabled={bulkBusy}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              )}

              {(() => {
                const comboByName = Object.fromEntries(combos.map((c) => [c.name, c.models]));
                if (filteredCombos.length === 0) {
                  const description = normalizedQuery
                    ? `No combos match "${searchQuery.trim()}". Try a shorter query, or clear the search to see all ${combos.length} combos.`
                    : usageFilter === "used"
                      ? "No combo has running agents or requests in the last 7 days."
                      : "Every combo has running agents or requests in the last 7 days.";
                  return (
                    <EmptyState
                      icon="search"
                      title="No matching combos"
                      description={description}
                      action={
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setSearchQuery("");
                            setUsageFilter("all");
                          }}
                        >
                          Show all combos
                        </Button>
                      }
                    />
                  );
                }
                return (
                  <Card padding="none">
                    <div className={`hidden border-b border-w-10 bg-w-5 px-4 py-2 md:grid ${HEAD_GRID} md:items-center md:gap-3`}>
                      <SelectAllBox
                        checked={allSelected}
                        indeterminate={someSelected && !allSelected}
                        onChange={toggleSelectAll}
                        label={`Select all ${filteredCombos.length} combos`}
                      />
                      <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Name</span>
                      <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Route</span>
                      <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Strategy</span>
                      <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Limits</span>
                      <span className="sr-only">Actions</span>
                    </div>
                    <div className="flex items-center gap-2 border-b border-w-10 bg-w-5 px-4 py-2 md:hidden">
                      <SelectAllBox
                        checked={allSelected}
                        indeterminate={someSelected && !allSelected}
                        onChange={toggleSelectAll}
                        label={`Select all ${filteredCombos.length} combos`}
                      />
                      <span className="text-xs text-muted">
                        {someSelected ? `${selectedIds.length} selected` : `Select all (${filteredCombos.length})`}
                      </span>
                    </div>
                    <div className="flex flex-col">
                      {paginatedCombos.map((combo) => (
                        <ComboRow
                          key={combo.id}
                          combo={combo}
                          getCaps={getCaps}
                          comboByName={comboByName}
                          activeProviders={activeProviders}
                          copied={copied}
                          onCopy={copy}
                          onEdit={() => setEditingCombo(combo)}
                          onDelete={() => handleDelete(combo.id)}
                          strategy={comboStrategies[combo.name] || {}}
                          onSetStrategy={(patch) => handleSetComboStrategy(combo.name, patch)}
                          selected={selectedIds.includes(combo.id)}
                          onToggleSelect={() => toggleSelect(combo.id)}
                          requests={routingData ? (comboTraffic[combo.name] || 0) : null}
                          status={status}
                          upgrades={upgrades.filter((u) => u.scope === "combo" && u.comboId === combo.id && !u.ignored)}
                        />
                      ))}
                    </div>
                  </Card>
                );
              })()}

              {filteredCombos.length > 0 && (
                <Pagination
                  currentPage={activePage}
                  pageSize={pageSize}
                  totalItems={filteredCombos.length}
                  onPageChange={setPage}
                  onPageSizeChange={(size) => {
                    setPageSize(size);
                    setPage(1);
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === "rules" && (
        <div className="flex flex-col gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// Routing rules</p>
          <p className="text-[12px] text-muted mt-0.5">
            Rewrite a requested model to another provider or model before routing. Hit counts cover the last 7 days.
          </p>
        </div>
        {routingError && (
          <Card className="flex items-center justify-between gap-3 border-danger/30 bg-danger-soft p-3 text-[13px]" role="alert">
            <span className="text-danger">{routingError}</span>
            <button type="button" onClick={loadRouting} className="text-xs font-medium text-muted hover:text-foreground">Retry</button>
          </Card>
        )}
        {!routingData && routingLoading ? (
          <div className="flex flex-col gap-px border border-w-10 bg-w-10" role="status" aria-busy="true" aria-label="Loading routing rules">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex h-12 items-center gap-4 bg-surface px-4">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-48" />
                <Skeleton className="ml-auto h-3 w-16" />
              </div>
            ))}
          </div>
        ) : routingData ? (
          <RoutingPanel rewrites={routingData.rewrites || []} ruleStats={routingData.rules || []} onChanged={loadRouting} />
        ) : null}
        </div>
      )}

      {activeTab === "adapters" && (
        <CapacityAdapterSection
          capacityAdapter={capacityAdapter}
          onChange={handleSetCapacityAdapter}
          activeProviders={activeProviders}
          getCaps={getCaps}
        />
      )}

      {showCreateModal && (
        <ComboFormModal
          key="create"
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSave={handleCreate}
          activeProviders={activeProviders}
          status={status}
        />
      )}

      {editingCombo && (
        <ComboFormModal
          key={editingCombo.id}
          isOpen={!!editingCombo}
          combo={editingCombo}
          onClose={() => setEditingCombo(null)}
          onSave={(data) => handleUpdate(editingCombo.id, data)}
          spreads={comboStrategies[editingCombo.name]?.fallbackStrategy === "spread"}
          activeProviders={activeProviders}
          status={status}
        />
      )}

      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => !confirmState?.loading && setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        confirmText={confirmState?.confirmText || "Confirm"}
        variant={confirmState?.variant || "danger"}
        loading={!!confirmState?.loading}
      />
    </div>
  );
}

function CapacityAdapterSection({ capacityAdapter, onChange, activeProviders, getCaps }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// Vision adapter</p>
          <p className="text-[12px] text-muted mt-0.5">
            Your model can&apos;t read image/audio? Auto-switches to a model in the pool below.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {CAPACITY_ADAPTER_CAPS.map((cap) => (
          <CapacityAdapterCap
            key={cap.key}
            cap={cap}
            entry={capacityAdapter[cap.key] || EMPTY_CAP_ENTRY}
            onChange={(entry) => onChange({ ...capacityAdapter, [cap.key]: entry })}
            activeProviders={activeProviders}
            getCaps={getCaps}
          />
        ))}
      </div>
    </div>
  );
}

function CapacityAdapterCap({ cap, entry, onChange, activeProviders, getCaps }) {
  const [showModelSelect, setShowModelSelect] = useState(false);
  const { enabled, roundRobin, models } = entry;

  const patch = (p) => onChange({ ...entry, ...p });

  const handleAdd = (model) => {
    const value = model?.value || model?.name || model;
    if (!value || models.includes(value)) return;
    patch({ models: [...models, value] });
  };

  const handleDeselect = (model) => {
    const value = model?.value || model?.name || model;
    const next = models.filter((m) => m !== value);
    patch({ models: next.length === 0 ? [DEFAULT_FALLBACK_MODEL] : next });
  };

  const handleRemove = (index) => {
    const next = models.filter((_, i) => i !== index);
    patch({ models: next.length === 0 ? [DEFAULT_FALLBACK_MODEL] : next });
  };

  const handleMove = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= models.length) return;
    const next = [...models];
    [next[index], next[target]] = [next[target], next[index]];
    patch({ models: next });
  };

  return (
    <Card padding="sm" className={`group ${!enabled ? "opacity-50" : ""}`}>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          <Toggle
            checked={enabled}
            onChange={(v) => patch({ enabled: v })}
            aria-label={`Enable ${cap.label} adapter`}
          />
          <div className="flex size-8 shrink-0 items-center justify-center border border-w-10 bg-w-5">
            <span className="material-symbols-outlined text-icon text-[16px]">{cap.icon}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <code className="font-mono text-sm font-medium">{cap.label}</code>
              <span className="text-[10px] text-muted">{cap.desc}</span>
            </div>
          </div>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3 sm:shrink-0">
          <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none">
            <Toggle
              checked={roundRobin}
              onChange={(v) => patch({ roundRobin: v })}
              disabled={!enabled}
              aria-label={`Round-robin ${cap.label} adapter`}
            />
            <span>Round</span>
          </label>
          <Button
            icon="add"
            variant="ghost"
            size="sm"
            onClick={() => setShowModelSelect(true)}
            disabled={!enabled}
            title={`Add ${cap.label} model`}
          >
            Add Model
          </Button>
        </div>
      </div>

      {models.length === 0 ? (
        <div className="mt-3 py-2 text-center text-xs text-muted italic">
          No models in pool (will fallback to {DEFAULT_FALLBACK_MODEL})
        </div>
      ) : (
        <div className="mt-3 overflow-hidden border border-w-10">
          <table className="ui-table">
            <thead>
              <tr>
                <th className="w-12 text-center">#</th>
                <th>Model</th>
                <th className="w-24 text-center">Order</th>
                <th className="w-12"></th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {models.map((model, index) => (
                <tr key={`${model}-${index}`}>
                  <td className="text-center text-muted text-[11px] font-sans">
                    #{index + 1}
                  </td>
                  <td>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{model}</span>
                      <CapacityBadges caps={getCaps?.(model)} />
                      {model === DEFAULT_FALLBACK_MODEL && (
                        <Badge variant="success" size="sm">free default</Badge>
                      )}
                    </div>
                  </td>
                  <td className="text-center">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMove(index, -1)}
                        disabled={!enabled || index === 0}
                        className={`p-1 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${
                          !enabled || index === 0
                            ? "text-muted/20 cursor-not-allowed"
                            : "text-muted hover:text-foreground hover:bg-w-10"
                        }`}
                        title="Move up"
                      >
                        <span className="material-symbols-outlined text-[16px] leading-none">arrow_upward</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMove(index, 1)}
                        disabled={!enabled || index === models.length - 1}
                        className={`p-1 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${
                          !enabled || index === models.length - 1
                            ? "text-muted/20 cursor-not-allowed"
                            : "text-muted hover:text-foreground hover:bg-w-10"
                        }`}
                        title="Move down"
                      >
                        <span className="material-symbols-outlined text-[16px] leading-none">arrow_downward</span>
                      </button>
                    </div>
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => handleRemove(index)}
                      disabled={!enabled}
                      className={`p-1 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${
                        !enabled
                          ? "text-muted/20 cursor-not-allowed"
                          : "text-muted hover:text-danger hover:bg-danger-soft"
                      }`}
                      title="Remove model"
                    >
                      <span className="material-symbols-outlined text-[16px] leading-none">close</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModelSelect && (
        <ModelSelectModal
          isOpen={showModelSelect}
          onClose={() => setShowModelSelect(false)}
          onSelect={handleAdd}
          onDeselect={handleDeselect}
          activeProviders={activeProviders}
          title={`Add ${cap.label} Model`}
          addedModelValues={models}
          capFilter={cap.key}
          closeOnSelect={false}
        />
      )}
    </Card>
  );
}

export default function CombosPage() {
  const role = useDashboardRole();
  if (!role) return <CombosSkeleton />;
  if (role !== "admin") return <OperatorCombos />;
  return (
    <Suspense fallback={<CombosSkeleton />}>
      <AdminCombos />
    </Suspense>
  );
}
