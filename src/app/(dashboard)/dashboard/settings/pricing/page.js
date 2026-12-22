"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Card,
  Button,
  Badge,
  Drawer,
  Dropdown,
  EmptyState,
  Input,
  Pagination,
  PageHeader,
  Select,
  Skeleton,
  SegmentedControl,
  StatTile,
  Toggle,
  ConfirmModal,
} from "@/shared/components/ui";
import PricingModal from "@/shared/components/PricingModal";
import { useNotificationStore } from "@/store/notificationStore";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { formatUsd, formatInt } from "@/shared/utils/format.js";
import { applyPeak, effectiveRates, isPeak } from "open-sse/providers/peakPricing.js";
import {
  RATE_FIELDS, PeakBadge, PeakEditor, PeakHoursCard, PeakRates, PeakToggle, checkPeak, parseRates, peakForm, rateLabel, useNow,
} from "./components/PeakHours";

const PAGE_SIZE = 25;

const SORT_COLUMNS = [
  { key: "provider", label: "Provider", numeric: false },
  { key: "model", label: "Model", numeric: false },
  { key: "input", label: "Input", numeric: true },
  { key: "output", label: "Output", numeric: true },
  { key: "cached", label: "Cached", numeric: true },
  { key: "cache_creation", label: "Cache write", numeric: true },
];

function rateValue(rates, field) {
  const value = Number(rates?.[field]);
  return Number.isFinite(value) ? value : 0;
}

function rateText(value) {
  const n = Number(value || 0);
  return `$${n.toFixed(n > 0 && n < 0.1 ? 4 : 2)}`;
}

function RateCell({ row, field, now }) {
  const peakNow = isPeak(row.rates.peak, now);
  const peakRates = row.rates.peak ? applyPeak(row.rates) : null;
  const value = rateValue(peakNow ? peakRates : row.rates, field);
  const other = peakRates ? rateValue(peakNow ? row.rates : peakRates, field) : null;
  return (
    <td className="text-right font-mono text-[12px] text-w-90 tabular-nums whitespace-nowrap" title={formatUsd(value)}>
      {rateText(value)}
      {peakRates && <span className="block text-[11px] text-muted">{peakNow ? "off-peak" : "peak"} {rateText(other)}</span>}
    </td>
  );
}

export default function PricingSettingsPage() {
  const now = useNow();
  const [showModal, setShowModal] = useState(false);
  const [pricing, setPricing] = useState(null);
  const [overrides, setOverrides] = useState({});
  const [inUse, setInUse] = useState([]);
  const [scope, setScope] = useState("used");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [sortKey, setSortKey] = useState("provider");
  const [sortDir, setSortDir] = useState("asc");
  const [page, setPage] = useState(1);
  const [openMenu, setOpenMenu] = useState(null);
  const [showHelp, setShowHelp] = useState(false);
  const [edit, setEdit] = useState(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [resetTarget, setResetTarget] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [resetAllOpen, setResetAllOpen] = useState(false);
  const notify = useNotificationStore();
  const { copy } = useCopyToClipboard();

  const loadPricing = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/pricing?overrides=1", { cache: "no-store" });
      if (!response.ok) throw new Error("request failed");
      const data = await response.json();
      const isEnvelope = data && typeof data === "object" && data.pricing && typeof data.pricing === "object" && data.overrides && typeof data.overrides === "object";
      setPricing(isEnvelope ? data.pricing : data);
      setOverrides(isEnvelope ? data.overrides : {});
      setInUse(isEnvelope && Array.isArray(data.inUse) ? data.inUse : []);
    } catch (err) {
      console.error("Failed to load pricing:", err);
      setError("Failed to load pricing");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPricing();
  }, [loadPricing]);

  const providers = useMemo(() => {
    if (!pricing) return [];
    return [...new Set([...Object.keys(pricing), ...inUse.map((row) => row.provider)])].sort((a, b) => a.localeCompare(b));
  }, [pricing, inUse]);

  const rows = useMemo(() => {
    if (!pricing) return [];
    const list = [];
    for (const [provider, models] of Object.entries(pricing)) {
      for (const [model, rates] of Object.entries(models || {})) {
        const custom = Boolean(overrides?.[provider]?.[model]);
        list.push({ provider, providerName: provider, model, rates: rates || {}, custom, requests: 0 });
      }
    }
    const known = new Map(list.map((row) => [`${row.provider}|${row.model}`, row]));
    for (const used of inUse) {
      const row = known.get(`${used.provider}|${used.model}`);
      if (row) Object.assign(row, { providerName: used.providerName, requests: used.requests });
      else list.push({ ...used, noRates: !used.rates, rates: used.rates || {}, custom: false });
    }
    return list;
  }, [pricing, overrides, inUse]);

  const names = useMemo(() => new Map(rows.map((row) => [row.provider, row.providerName])), [rows]);

  const customCount = useMemo(() => rows.filter((row) => row.custom).length, [rows]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (scope === "used" && !row.requests) return false;
      if (providerFilter !== "all" && row.provider !== providerFilter) return false;
      if (needle && !`${row.providerName} ${row.provider} ${row.model}`.toLowerCase().includes(needle)) return false;
      return true;
    });
    const column = SORT_COLUMNS.find((c) => c.key === sortKey) || SORT_COLUMNS[0];
    const dir = sortDir === "desc" ? -1 : 1;
    return list.sort((a, b) => {
      if (column.numeric) {
        const diff = rateValue(effectiveRates(a.rates, now), column.key) - rateValue(effectiveRates(b.rates, now), column.key);
        if (diff !== 0) return diff * dir;
      } else {
        const av = column.key === "provider" ? a.provider : a.model;
        const bv = column.key === "provider" ? b.provider : b.model;
        const diff = String(av).localeCompare(String(bv));
        if (diff !== 0) return diff * dir;
      }
      return a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model);
    });
  }, [rows, query, scope, providerFilter, sortKey, sortDir, now]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleSort = (key) => {
    setPage(1);
    if (sortKey === key) {
      setSortDir((dir) => (dir === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "provider" || key === "model" ? "asc" : "desc");
    }
  };

  const clearFilters = () => {
    setQuery("");
    setProviderFilter("all");
    setScope("all");
    setPage(1);
  };

  const openEdit = (row) => {
    setOpenMenu(null);
    setEditError("");
    setEdit({
      provider: row.provider,
      model: row.model,
      existingOverride: row.custom,
      values: Object.fromEntries(RATE_FIELDS.map((field) => [field, String(rateValue(row.rates, field))])),
      original: Object.fromEntries(RATE_FIELDS.map((field) => [field, rateValue(row.rates, field)])),
      ...peakForm(row.rates, rateValue),
      originalPeak: JSON.stringify(checkPeak(peakForm(row.rates, rateValue)).value),
    });
  };

  const setEditField = (field, value) => {
    setEdit((prev) => (prev ? { ...prev, values: { ...prev.values, [field]: value } } : prev));
  };

  const updateEdit = (patch) => {
    setEditError("");
    setEdit((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const setPeakField = (field, value) => {
    setEdit((prev) => (prev ? { ...prev, peakValues: { ...prev.peakValues, [field]: value } } : prev));
  };

  const handleSaveEdit = async () => {
    if (!edit) return;
    const parsed = parseRates(edit.values);
    if (!parsed) {
      setEditError("Enter a non-negative number for every rate.");
      return;
    }
    const peak = checkPeak(edit);
    if (!peak.ok) {
      setEditError(peak.message);
      return;
    }
    if (RATE_FIELDS.every((field) => parsed[field] === edit.original[field]) && JSON.stringify(peak.value) === edit.originalPeak) {
      setEdit(null);
      return;
    }
    const payload = { [edit.provider]: { [edit.model]: { ...parsed, peak: peak.value } } };

    setSaving(true);
    setEditError("");
    try {
      const response = await fetch("/api/pricing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Failed to save pricing");
      notify.success("Pricing saved");
      setEdit(null);
      await loadPricing();
    } catch (err) {
      setEditError(err.message || "Failed to save pricing");
    } finally {
      setSaving(false);
    }
  };

  const handleResetModel = async () => {
    if (!resetTarget) return;
    setResetting(true);
    try {
      const params = new URLSearchParams({ provider: resetTarget.provider, model: resetTarget.model });
      const response = await fetch(`/api/pricing?${params.toString()}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Failed to reset pricing");
      notify.success("Pricing reset to default");
      setResetTarget(null);
      await loadPricing();
    } catch (err) {
      notify.error(err.message || "Failed to reset pricing");
      setResetTarget(null);
    } finally {
      setResetting(false);
    }
  };

  const handleResetAll = async () => {
    setResetting(true);
    try {
      const response = await fetch("/api/pricing", { method: "DELETE" });
      if (!response.ok) throw new Error("Failed to reset pricing");
      notify.success("Pricing reset to defaults");
      setResetAllOpen(false);
      await loadPricing();
    } catch (err) {
      notify.error(err.message || "Failed to reset pricing");
      setResetAllOpen(false);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
      <PageHeader
        title="Pricing"
        description="Rates per 1M tokens for cost tracking and calculations"
        count={loading ? undefined : formatInt(rows.length)}
        actions={
          <>
            {customCount > 0 && (
              <Button size="sm" variant="danger" onClick={() => setResetAllOpen(true)} disabled={loading}>
                Reset all overrides
              </Button>
            )}
            <Button size="sm" icon="edit" onClick={() => setShowModal(true)}>
              Edit all pricing
            </Button>
          </>
        }
      />

      {error && (
        <div className="flex items-center justify-between gap-3 border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
          <span>{error}</span>
          <Button size="sm" variant="ghost" onClick={loadPricing}>Retry</Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 md:grid-cols-3">
        <StatTile label="Models" value={loading ? <Skeleton className="h-7 w-20" /> : formatInt(rows.length)} className="border-0" />
        <StatTile label="Providers" value={loading ? <Skeleton className="h-7 w-16" /> : formatInt(providers.length)} className="border-0" />
        <StatTile label="Custom overrides" value={loading ? <Skeleton className="h-7 w-16" /> : formatInt(customCount)} subtitle="Models with your own rates" className="border-0" />
      </div>

      <Card
        title="Model pricing"
        action={
          <Button size="sm" variant="ghost" onClick={() => setShowHelp((v) => !v)} aria-expanded={showHelp}>
            {showHelp ? "Hide help" : "How cost is calculated"}
          </Button>
        }
      >
        {showHelp && (
          <div className="mb-4 flex flex-col gap-3 border border-w-10 bg-well p-3 text-[13px] text-label">
            <p>
              <strong className="text-foreground">Cost calculation:</strong> a request costs
              (uncached input x input rate) + (cache reads x cached rate) + (cache writes x cache creation rate) + (output x output rate),
              divided by 1,000,000.
            </p>
            <p>
              <strong className="text-foreground">Rates:</strong> all prices are in dollars per 1M tokens. An input rate of 2.50 means $2.50 per 1,000,000 input tokens.
            </p>
            <ul className="list-disc list-inside ml-2 flex flex-col gap-1">
              <li><strong className="text-foreground">Input:</strong> uncached prompt tokens</li>
              <li><strong className="text-foreground">Output:</strong> completion and response tokens</li>
              <li><strong className="text-foreground">Cached:</strong> cache read tokens (typically 10% of the input rate)</li>
              <li><strong className="text-foreground">Cache write:</strong> tokens used to create a cache entry (falls back to the input rate)</li>
              <li><strong className="text-foreground">Reasoning:</strong> reasoning tokens (fall back to the output rate)</li>
            </ul>
            <p>
              <strong className="text-foreground">Peak hours:</strong> some models cost more at certain times. The rate that applies is the one valid when the request finished and was recorded. Stored costs are not recalculated.
            </p>
            <p>
              Models marked <Badge variant="highlight" size="sm" dot>Custom</Badge> use rates you set yourself. Reset a model to restore the built-in rates.
            </p>
          </div>
        )}

        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-64">
            <Input
              type="search"
              aria-label="Search models"
              placeholder="Search provider or model..."
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              icon="search"
            />
          </div>
          <SegmentedControl options={[{ value: "used", label: "In use" }, { value: "all", label: "All" }]} value={scope} onChange={(value) => { setPage(1); setScope(value); }} />
          <Select
            aria-label="Filter by provider"
            value={providerFilter}
            onChange={(e) => { setProviderFilter(e.target.value); setPage(1); }}
            options={[
              { value: "all", label: `All providers (${providers.length})` },
              ...providers.map((provider) => ({ value: provider, label: names.get(provider) || provider })),
            ]}
            className="w-full sm:w-56"
          />
        </div>

        {loading ? (
          <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label="Loading pricing data">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="grid grid-cols-5 items-center gap-3 border-b border-w-5 py-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3.5 w-14" />
                <Skeleton className="h-3.5 w-14" />
                <Skeleton className="h-3.5 w-14" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon="sell"
            title="No pricing data"
            description="No model rates are available right now. Reload the page or add custom rates."
            actionLabel="Retry"
            onAction={loadPricing}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon="search_off"
            title="No models found"
            description="No model matches your search or provider filter."
            actionLabel="Clear filters"
            onAction={clearFilters}
          />
        ) : (
          <>
            <div className="overflow-x-auto border border-w-10">
              <table className="ui-table min-w-[720px]">
                <thead>
                  <tr>
                    {SORT_COLUMNS.map((column) => {
                      const active = sortKey === column.key;
                      return (
                        <th
                          key={column.key}
                          scope="col"
                          aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                          className={column.numeric ? "text-right" : undefined}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(column.key)}
                            className={`inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.02em] transition-[color] duration-150 ease-terminal hover:text-foreground ${active ? "text-foreground" : "text-label"} ${column.numeric ? "flex-row-reverse" : ""}`}
                          >
                            {column.label}
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                              {active ? (sortDir === "asc" ? "arrow_upward" : "arrow_downward") : "unfold_more"}
                            </span>
                          </button>
                        </th>
                      );
                    })}
                    <th scope="col" className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.map((row) => (
                    <tr key={`${row.provider}:${row.model}`}>
                      <td className="text-[13px] text-w-90 whitespace-nowrap" title={row.provider}>{row.providerName}</td>
                      <td>
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-mono text-[12px] text-foreground" title={row.model}>{row.model}</span>
                          {row.rates.peak && <PeakBadge peak={row.rates.peak} now={now} />}
                          {row.custom && <Badge variant="highlight" size="sm" dot>Custom</Badge>}
                          {row.noRates && <Badge variant="warning" size="sm">No price</Badge>}
                        </div>
                      </td>
                      {["input", "output", "cached", "cache_creation"].map((field) => <RateCell key={field} row={row} field={field} now={now} />)}
                      <td className="text-right">
                        <div className="relative inline-block">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            icon="more_horiz"
                            aria-label={`Actions for ${row.provider} ${row.model}`}
                            aria-haspopup="menu"
                            aria-expanded={openMenu === `${row.provider}:${row.model}`}
                            onClick={() => setOpenMenu((cur) => (cur === `${row.provider}:${row.model}` ? null : `${row.provider}:${row.model}`))}
                          />
                          <Dropdown open={openMenu === `${row.provider}:${row.model}`} align="right">
                            <Dropdown.Item onClick={() => openEdit(row)}>Edit rates</Dropdown.Item>
                            <Dropdown.Item
                              onClick={() => { copy(row.model, "pricing-model"); setOpenMenu(null); }}
                            >
                              Copy model id
                            </Dropdown.Item>
                            {row.custom && (
                              <Dropdown.Item
                                danger
                                onClick={() => { setOpenMenu(null); setResetTarget(row); }}
                              >
                                Reset to default
                              </Dropdown.Item>
                            )}
                          </Dropdown>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={safePage}
              pageSize={PAGE_SIZE}
              totalItems={filtered.length}
              onPageChange={(next) => setPage(Math.max(1, Math.min(totalPages, next)))}
              className="px-0 pb-0"
            />
          </>
        )}
      </Card>

      {!loading && pricing && <PeakHoursCard rows={rows} names={names} now={now} />}

      <Drawer
        isOpen={Boolean(edit)}
        onClose={() => { if (!saving) setEdit(null); }}
        title={edit ? `${names.get(edit.provider) || edit.provider} / ${edit.model}` : "Edit rates"}
        width="md"
      >
        {edit && (
          <div className="flex flex-col gap-4">
            <p className="text-[13px] text-w-70">Rates in dollars per 1M tokens.</p>
            <PeakToggle checked={edit.peakOn} onChange={(peakOn) => updateEdit({ peakOn })} />
            {edit.peakOn ? (
              <>
                <PeakRates values={edit.values} peakValues={edit.peakValues} onBase={setEditField} onPeak={setPeakField} disabled={saving} />
                <PeakEditor form={edit} onChange={updateEdit} disabled={saving} now={now} />
              </>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {RATE_FIELDS.map((field) => (
                  <Input
                    key={field}
                    type="number"
                    min="0"
                    step="0.0001"
                    label={rateLabel(field)}
                    value={edit.values[field]}
                    onChange={(e) => setEditField(field, e.target.value)}
                    disabled={saving}
                    inputClassName="font-mono text-right"
                  />
                ))}
              </div>
            )}
            {editError && <p className="text-[12px] text-danger" role="alert">{editError}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setEdit(null)} disabled={saving}>
                Cancel
              </Button>
              <Button variant="primary" onClick={handleSaveEdit} loading={saving}>
                Save rates
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      <ConfirmModal
        isOpen={Boolean(resetTarget)}
        onClose={() => { if (!resetting) setResetTarget(null); }}
        onConfirm={handleResetModel}
        title="Reset pricing"
        message={resetTarget ? `Reset ${names.get(resetTarget.provider) || resetTarget.provider} / ${resetTarget.model} to the built-in rates?` : ""}
        confirmText="Reset"
        cancelText="Cancel"
        variant="danger"
        loading={resetting}
      />

      <ConfirmModal
        isOpen={resetAllOpen}
        onClose={() => { if (!resetting) setResetAllOpen(false); }}
        onConfirm={handleResetAll}
        title="Reset all pricing"
        message="Remove every custom price override and restore the built-in rates? This cannot be undone."
        confirmText="Reset all"
        cancelText="Cancel"
        variant="danger"
        loading={resetting}
      />

      {showModal && (
        <PricingModal
          isOpen={showModal}
          onClose={() => setShowModal(false)}
          onSave={loadPricing}
        />
      )}
    </div>
  );
}
