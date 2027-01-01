"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getStatusVariant as getConnectionStatusVariant } from "@/shared/utils/connectionStatus";
import PropTypes from "prop-types";
import { Card, Badge, Button, Modal, Select, Input, Toggle, ConfirmModal, EmptyState, Skeleton } from "@/shared/components/ui";
import EditConnectionModal from "@/shared/components/EditConnectionModal";
import Dropdown from "@/shared/components/Dropdown";
import RowMenu from "@/shared/components/RowMenu";
import { readableError } from "@/shared/utils/errorText";
import { formatAgo } from "@/shared/utils/format";
import ScheduleBadge from "@/shared/components/ScheduleBadge";
import lazyDialog from "@/shared/components/lazyDialog";
import { useNotificationStore } from "@/store/notificationStore";
import WebLoginButton from "./WebLoginButton";
import useComboStatus from "@/shared/hooks/useComboStatus";
import { isOldError, parseMaxAgents } from "../utils";

const AccountScheduleModal = lazyDialog(() => import("@/shared/components/AccountScheduleModal"));

function CooldownTimer({ until }) {
  const [remaining, setRemaining] = useState("");

  useEffect(() => {
    const update = () => {
      const diff = new Date(until).getTime() - Date.now();
      if (diff <= 0) { setRemaining(""); return; }
      const s = Math.floor(diff / 1000);
      if (s < 60) setRemaining(`${s}s`);
      else if (s < 3600) setRemaining(`${Math.floor(s / 60)}m ${s % 60}s`);
      else setRemaining(`${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [until]);

  if (!remaining) return null;
  return <span className="font-mono text-[11px] text-warning">Cooldown {remaining}</span>;
}

CooldownTimer.propTypes = { until: PropTypes.string.isRequired };

function ConnectionRow({ connection, proxyPools, isOAuth, isFirst, isLast, onMoveUp, onMoveDown, onToggleActive, onUpdateProxy, onEdit, onDelete, onUsageHours, agentStatus = null, onUpdateMaxAgents = null }) {
  const [showProxyDropdown, setShowProxyDropdown] = useState(false);
  const [updatingProxy, setUpdatingProxy] = useState(false);
  const [isCooldown, setIsCooldown] = useState(false);
  const [editingAgents, setEditingAgents] = useState(false);
  const [agentsInput, setAgentsInput] = useState("");
  const [agentsError, setAgentsError] = useState("");
  const [savingAgents, setSavingAgents] = useState(false);
  const proxyDropdownRef = useRef(null);

  const proxyPoolMap = new Map((proxyPools || []).map((p) => [p.id, p]));
  const boundProxyPoolId = connection.providerSpecificData?.proxyPoolId || null;
  const boundProxyPool = boundProxyPoolId ? proxyPoolMap.get(boundProxyPoolId) : null;
  const hasLegacyProxy = connection.providerSpecificData?.connectionProxyEnabled === true && !!connection.providerSpecificData?.connectionProxyUrl;
  const hasAnyProxy = !!boundProxyPoolId || hasLegacyProxy;

  const proxyDisplayText = boundProxyPool
    ? `Pool: ${boundProxyPool.name}`
    : boundProxyPoolId ? `Pool: ${boundProxyPoolId} (inactive/missing)`
    : hasLegacyProxy ? `Legacy: ${connection.providerSpecificData?.connectionProxyUrl}` : "";

  let maskedProxyUrl = "";
  const rawProxyUrl = boundProxyPool?.proxyUrl || connection.providerSpecificData?.connectionProxyUrl;
  if (rawProxyUrl) {
    try {
      const p = new URL(rawProxyUrl);
      maskedProxyUrl = `${p.protocol}//${p.hostname}${p.port ? `:${p.port}` : ""}`;
    } catch { maskedProxyUrl = rawProxyUrl; }
  }

  const noProxyText = boundProxyPool?.noProxy || connection.providerSpecificData?.connectionNoProxy || "";
  const proxyBadgeVariant = boundProxyPool?.isActive === true ? "highlight" : (boundProxyPoolId || hasLegacyProxy) ? "danger" : "default";

  const modelLockUntil = Object.entries(connection)
    .filter(([k]) => k.startsWith("modelLock_"))
    .map(([, v]) => v).filter(Boolean).sort()[0] || null;

  useEffect(() => {
    const check = () => {
      const until = Object.entries(connection)
        .filter(([k]) => k.startsWith("modelLock_"))
        .map(([, v]) => v).filter(v => v && new Date(v).getTime() > Date.now()).sort()[0] || null;
      setIsCooldown(!!until);
    };
    check();
    const t = modelLockUntil ? setInterval(check, 1000) : null;
    return () => { if (t) clearInterval(t); };
  }, [modelLockUntil]);

  useEffect(() => {
    if (!showProxyDropdown) return;
    const handler = (e) => {
      if (proxyDropdownRef.current && !proxyDropdownRef.current.contains(e.target))
        setShowProxyDropdown(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showProxyDropdown]);

  const effectiveStatus = connection.testStatus === "unavailable" && !isCooldown ? "active" : connection.testStatus;
  const getStatusVariant = () => getConnectionStatusVariant(connection.isActive, effectiveStatus);

  const errorAge = connection.lastErrorAt ? formatAgo(connection.lastErrorAt) : "";
  const errorOld = effectiveStatus === "active" && isOldError(connection.lastErrorAt);

  const agentRunning = agentStatus?.running ?? 0;
  const agentMax = agentStatus?.max ?? connection.providerSpecificData?.maxAgents ?? null;
  const agentsLabel = agentMax ? `${agentRunning} of ${agentMax}` : `${agentRunning}, no limit`;

  const openAgentsEditor = () => {
    setAgentsInput(agentMax ? String(agentMax) : "");
    setAgentsError("");
    setEditingAgents(true);
  };

  const closeAgentsEditor = () => {
    if (savingAgents) return;
    setEditingAgents(false);
    setAgentsError("");
  };

  const saveAgents = async (nextValue) => {
    if (savingAgents) return;
    setSavingAgents(true);
    try {
      await onUpdateMaxAgents(nextValue);
      setEditingAgents(false);
      setAgentsError("");
    } catch {
      setAgentsError("Could not save. Try again.");
    } finally {
      setSavingAgents(false);
    }
  };

  const submitAgents = () => {
    if (savingAgents) return;
    const parsed = parseMaxAgents(agentsInput);
    if (!parsed.valid) {
      setAgentsError("Enter a whole number above 0.");
      return;
    }
    if (parsed.value === null) {
      setAgentsError("Enter a number above 0, or use Clear.");
      return;
    }
    saveAgents(parsed.value);
  };

  const handleAgentsKeyDown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitAgents();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeAgentsEditor();
    }
  };

  const displayName = isOAuth
    ? connection.name || connection.email || connection.displayName || "OAuth Account"
    : connection.name;

  const handleSelectProxy = async (poolId) => {
    setUpdatingProxy(true);
    try { await onUpdateProxy(poolId === "__none__" ? null : poolId); }
    finally { setUpdatingProxy(false); setShowProxyDropdown(false); }
  };

  return (
    <tr className={connection.isActive === false ? "opacity-60" : undefined}>
      <td className="w-16">
        <div className="flex items-center gap-1.5">
          <div className="flex flex-col">
            <button
              type="button"
              onClick={onMoveUp}
              disabled={isFirst}
              className="p-0 text-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              aria-label={`Move ${displayName} up`}
            >
              <span className="material-symbols-outlined text-[14px]">keyboard_arrow_up</span>
            </button>
            <button
              type="button"
              onClick={onMoveDown}
              disabled={isLast}
              className="p-0 text-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              aria-label={`Move ${displayName} down`}
            >
              <span className="material-symbols-outlined text-[14px]">keyboard_arrow_down</span>
            </button>
          </div>
          <span className="font-mono text-[11px] text-muted">#{connection.priority}</span>
        </div>
      </td>
      <td>
        <div className="flex min-w-0 items-start gap-2">
          <span className="material-symbols-outlined shrink-0 text-[16px] text-icon">{isOAuth ? "lock" : "key"}</span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-foreground">{displayName}</p>
            {connection.lastError && connection.isActive !== false && (
              <p className={`mt-0.5 max-w-[360px] truncate text-[12px] ${errorOld ? "text-muted" : "text-danger"}`} title={connection.lastError}>
                {errorOld && errorAge ? `Last error ${errorAge}: ` : ""}
                {readableError(connection.lastError)}
              </p>
            )}
          </div>
        </div>
      </td>
      <td>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={getStatusVariant()} size="sm" dot>
            {connection.isActive === false ? "disabled" : (effectiveStatus || "Unknown")}
          </Badge>
          {isCooldown && connection.isActive !== false && <CooldownTimer until={modelLockUntil} />}
          {connection.isActive !== false && <ScheduleBadge state={connection.scheduleState} />}
        </div>
      </td>
      <td className="align-middle">
        {editingAgents ? (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                autoFocus
                aria-label={`Agents at once for ${displayName}`}
                aria-invalid={Boolean(agentsError)}
                placeholder="No limit"
                value={agentsInput}
                onChange={(e) => {
                  setAgentsInput(e.target.value);
                  setAgentsError("");
                }}
                onKeyDown={handleAgentsKeyDown}
                disabled={savingAgents}
                className="h-7 w-20 border border-w-10 bg-well px-2 font-mono text-[12px] text-foreground placeholder:text-faint hover:border-w-16 focus:border-w-40 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 focus:outline-none disabled:opacity-50"
              />
              <Button size="xs" variant="secondary" onClick={submitAgents} disabled={savingAgents} loading={savingAgents}>
                Save
              </Button>
              <Button size="xs" variant="ghost" onClick={() => saveAgents(null)} disabled={savingAgents}>
                Clear
              </Button>
            </div>
            {agentsError && <p role="alert" className="max-w-[200px] text-[11px] text-danger">{agentsError}</p>}
          </div>
        ) : (
          <button
            type="button"
            onClick={openAgentsEditor}
            disabled={!onUpdateMaxAgents}
            title="Requests running at once. Click to change the limit."
            aria-label={`Agents at once for ${displayName}: ${agentsLabel}. Change limit`}
            className="border-b border-dashed border-w-16 font-mono text-[12px] text-foreground hover:border-w-70 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:border-transparent disabled:cursor-default"
          >
            {agentsLabel}
          </button>
        )}
      </td>
      <td>
        {hasAnyProxy ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center gap-1.5">
              <Badge variant={proxyBadgeVariant} size="sm">Proxy</Badge>
              <span className="max-w-[240px] truncate text-[11px] text-muted" title={proxyDisplayText}>{proxyDisplayText}</span>
            </div>
            {maskedProxyUrl && (
              <code className="w-fit max-w-[260px] truncate border border-w-10 bg-well px-1 font-mono text-[11px] text-w-70">{maskedProxyUrl}</code>
            )}
            {noProxyText && (
              <span className="max-w-[320px] truncate text-[11px] text-muted" title={noProxyText}>no_proxy: {noProxyText}</span>
            )}
          </div>
        ) : (
          <span className="text-[12px] text-faint">-</span>
        )}
      </td>
      <td>
        <div className="flex items-center justify-end gap-1">
          {(proxyPools || []).length > 0 && (
            <div className="relative" ref={proxyDropdownRef}>
              <Button
                size="xs"
                variant="ghost"
                icon="lan"
                loading={updatingProxy}
                onClick={() => setShowProxyDropdown((v) => !v)}
                disabled={updatingProxy}
                title="Proxy pool"
                aria-label="Proxy pool"
              />
              <Dropdown open={showProxyDropdown}>
                <Dropdown.Item
                  active={!boundProxyPoolId}
                  onClick={() => handleSelectProxy("__none__")}
                >
                  None
                </Dropdown.Item>
                {(proxyPools || []).map((pool) => (
                  <Dropdown.Item
                    key={pool.id}
                    active={boundProxyPoolId === pool.id}
                    onClick={() => handleSelectProxy(pool.id)}
                  >
                    {pool.name}
                  </Dropdown.Item>
                ))}
              </Dropdown>
            </div>
          )}
          <RowMenu
            label={`More actions for ${displayName}`}
            items={[
              { label: "Usage hours", icon: "schedule", onClick: onUsageHours, active: connection.usageSchedule?.enabled === true },
              { label: "Edit", icon: "edit", onClick: onEdit },
              { label: "Delete", icon: "delete", onClick: onDelete, danger: true },
            ]}
          />
          <Toggle
            size="sm"
            checked={connection.isActive ?? true}
            onChange={onToggleActive}
            title={(connection.isActive ?? true) ? "Disable" : "Enable"}
            className="ml-1"
          />
        </div>
      </td>
    </tr>
  );
}

ConnectionRow.propTypes = {
  connection: PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
    email: PropTypes.string,
    displayName: PropTypes.string,
    testStatus: PropTypes.string,
    isActive: PropTypes.bool,
    lastError: PropTypes.string,
    priority: PropTypes.number,
  }).isRequired,
  proxyPools: PropTypes.array,
  isOAuth: PropTypes.bool.isRequired,
  isFirst: PropTypes.bool.isRequired,
  isLast: PropTypes.bool.isRequired,
  onMoveUp: PropTypes.func.isRequired,
  onMoveDown: PropTypes.func.isRequired,
  onToggleActive: PropTypes.func.isRequired,
  onUpdateProxy: PropTypes.func,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onUsageHours: PropTypes.func.isRequired,
  agentStatus: PropTypes.shape({
    running: PropTypes.number,
    max: PropTypes.number,
  }),
  onUpdateMaxAgents: PropTypes.func,
};

function AddApiKeyModal({ isOpen, provider, providerName, proxyPools, onSave, onClose }) {
  const NONE = "__none__";
  const [formData, setFormData] = useState({ name: "", apiKey: "", priority: 1, proxyPoolId: NONE, maxAgents: "" });
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState(null);
  const [saving, setSaving] = useState(false);

  const handleValidate = async () => {
    setValidating(true);
    try {
      const res = await fetch("/api/providers/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey: formData.apiKey }),
      });
      const data = await res.json();
      setValidationResult(data.valid ? "success" : "failed");
    } catch { setValidationResult("failed"); }
    finally { setValidating(false); }
  };

  const agentsParsed = parseMaxAgents(formData.maxAgents);
  const agentsError = agentsParsed.valid ? "" : "Enter a whole number above 0.";

  const handleSubmit = async () => {
    if (!provider || !formData.apiKey || !agentsParsed.valid) return;
    setSaving(true);
    try {
      let isValid = false;
      try {
        setValidating(true); setValidationResult(null);
        const res = await fetch("/api/providers/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, apiKey: formData.apiKey }),
        });
        const data = await res.json();
        isValid = !!data.valid;
        setValidationResult(isValid ? "success" : "failed");
      } catch { setValidationResult("failed"); }
      finally { setValidating(false); }
      await onSave({
        name: formData.name,
        apiKey: formData.apiKey,
        priority: formData.priority,
        proxyPoolId: formData.proxyPoolId === NONE ? null : formData.proxyPoolId,
        testStatus: isValid ? "active" : "unknown",
        ...(agentsParsed.value !== null ? { providerSpecificData: { maxAgents: agentsParsed.value } } : {}),
      });
    } finally { setSaving(false); }
  };

  if (!provider) return null;

  return (
    <Modal
      isOpen={isOpen}
      title={`Add ${providerName || provider} API Key`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} variant="ghost" disabled={saving}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!formData.name || !formData.apiKey || !agentsParsed.valid || saving} loading={saving}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          label="Name"
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          placeholder="Production Key"
        />
        <div className="flex items-end gap-2">
          <Input
            label="API Key"
            type="password"
            className="flex-1"
            value={formData.apiKey}
            onChange={(e) => setFormData({ ...formData, apiKey: e.target.value })}
          />
          <Button onClick={handleValidate} disabled={!formData.apiKey || validating || saving} variant="secondary" loading={validating}>
            {validating ? "Checking..." : "Check"}
          </Button>
        </div>
        {validationResult && (
          <Badge variant={validationResult === "success" ? "highlight" : "danger"} dot>
            {validationResult === "success" ? "Valid" : "Invalid"}
          </Badge>
        )}
        <Input
          id="connections-add-max-agents"
          label="Agents at once"
          type="number"
          min="1"
          step="1"
          inputMode="numeric"
          placeholder="No limit"
          value={formData.maxAgents}
          onChange={(e) => setFormData({ ...formData, maxAgents: e.target.value })}
          error={agentsError}
          hint={agentsError ? undefined : "How many requests your plan runs at the same time. Auto Spread fills these places first."}
        />
        <Input
          label="Priority"
          type="number"
          value={formData.priority}
          onChange={(e) => setFormData({ ...formData, priority: Number.parseInt(e.target.value) || 1 })}
        />
        <Select
          label="Proxy Pool"
          value={formData.proxyPoolId}
          onChange={(e) => setFormData({ ...formData, proxyPoolId: e.target.value })}
          options={[{ value: NONE, label: "None" }, ...(proxyPools || []).map((p) => ({ value: p.id, label: p.name }))]}
        />
      </div>
    </Modal>
  );
}

AddApiKeyModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  provider: PropTypes.string,
  providerName: PropTypes.string,
  proxyPools: PropTypes.array,
  onSave: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default function ConnectionsCard({ providerId, isOAuth, loginProviderId = null }) {
  const [connections, setConnections] = useState([]);
  const [proxyPools, setProxyPools] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedConnection, setSelectedConnection] = useState(null);
  const [scheduleHoursConnection, setScheduleHoursConnection] = useState(null);
  const [providerStrategy, setProviderStrategy] = useState(null);
  const [providerStickyLimit, setProviderStickyLimit] = useState("1");
  const [confirmState, setConfirmState] = useState(null);
  const notify = useNotificationStore();
  const comboStatus = useComboStatus();
  const agentStatusByConnection = new Map(
    (comboStatus?.accounts || []).map((account) => [account.id, { running: account.running || 0, max: account.max ?? null }]),
  );

  const fetch_ = useCallback(async () => {
    try {
      const [connRes, proxyRes, settingsRes] = await Promise.all([
        fetch("/api/providers", { cache: "no-store" }),
        fetch("/api/proxy-pools?isActive=true", { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
      ]);
      const connData = await connRes.json();
      const proxyData = await proxyRes.json();
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      if (connRes.ok) setConnections((connData.connections || []).filter((c) => c.provider === providerId));
      if (proxyRes.ok) setProxyPools(proxyData.proxyPools || []);
      const override = (settingsData.providerStrategies || {})[providerId] || {};
      setProviderStrategy(override.fallbackStrategy || null);
      setProviderStickyLimit(override.stickyRoundRobinLimit != null ? String(override.stickyRoundRobinLimit) : "1");
    } catch (e) { console.error("ConnectionsCard fetch error:", e); }
    finally { setLoading(false); }
  }, [providerId]);

  useEffect(() => { fetch_(); }, [fetch_]);

  const saveStrategy = async (strategy, stickyLimit) => {
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      const data = res.ok ? await res.json() : {};
      const current = data.providerStrategies || {};
      const override = {};
      if (strategy) override.fallbackStrategy = strategy;
      if (strategy === "round-robin" && stickyLimit !== "") override.stickyRoundRobinLimit = Number(stickyLimit) || 3;
      const updated = { ...current };
      if (Object.keys(override).length === 0) delete updated[providerId];
      else updated[providerId] = override;
      await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ providerStrategies: updated }) });
    } catch (e) { console.error("saveStrategy error:", e); notify.error("Failed to save round-robin strategy"); }
  };

  const handleSwapPriority = async (i1, i2) => {
    const next = [...connections];
    [next[i1], next[i2]] = [next[i2], next[i1]];
    setConnections(next);
    try {
      await Promise.all([
        fetch(`/api/providers/${next[i1].id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ priority: i1 }) }),
        fetch(`/api/providers/${next[i2].id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ priority: i2 }) }),
      ]);
    } catch { await fetch_(); }
  };

  const handleDelete = async (id) => {
    setConfirmState({
      title: "Delete Connection",
      message: "Delete this connection?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
          if (res.ok) setConnections((prev) => prev.filter((c) => c.id !== id));
          else notify.error("Failed to delete connection");
        } catch (e) { console.error("delete error:", e); notify.error("Failed to delete connection"); }
      }
    });
  };

  const handleToggleActive = async (id, isActive) => {
    try {
      const res = await fetch(`/api/providers/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isActive }) });
      if (res.ok) setConnections((prev) => prev.map((c) => c.id === id ? { ...c, isActive } : c));
      else notify.error("Failed to update connection");
    } catch (e) { console.error("toggle error:", e); notify.error("Failed to update connection"); }
  };

  const handleUpdateProxy = async (connId, proxyPoolId) => {
    try {
      const res = await fetch(`/api/providers/${connId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proxyPoolId: proxyPoolId || null }) });
      if (res.ok) setConnections((prev) => prev.map((c) => c.id === connId ? { ...c, providerSpecificData: { ...c.providerSpecificData, proxyPoolId: proxyPoolId || null } } : c));
      else notify.error("Failed to update proxy");
    } catch (e) { console.error("proxy error:", e); notify.error("Failed to update proxy"); }
  };

  const handleUpdateMaxAgents = async (connId, maxAgents) => {
    const res = await fetch(`/api/providers/${connId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerSpecificData: { maxAgents } }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    setConnections((prev) => prev.map((c) => (
      c.id === connId ? { ...c, providerSpecificData: { ...(c.providerSpecificData || {}), maxAgents } } : c
    )));
  };

  const handleSaveApiKey = async (formData) => {
    try {
      const res = await fetch("/api/providers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: providerId, ...formData }) });
      if (res.ok) { await fetch_(); setShowAddModal(false); }
      else notify.error("Failed to save connection");
    } catch (e) { console.error("save apikey error:", e); notify.error("Failed to save connection"); }
  };

  const handleUpdateConnection = async (formData) => {
    try {
      const res = await fetch(`/api/providers/${selectedConnection.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(formData) });
      if (res.ok) { await fetch_(); setShowEditModal(false); }
      else notify.error("Failed to update connection");
    } catch (e) { console.error("update connection error:", e); notify.error("Failed to update connection"); }
  };

  if (loading) {
    return (
      <Card title="CONNECTIONS" padding="none">
        <div className="flex flex-col">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex h-12 items-center gap-3 border-b border-w-5 px-4 last:border-b-0">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="ml-auto h-3.5 w-24" />
            </div>
          ))}
        </div>
      </Card>
    );
  }

  return (
    <>
      <Card
        title="CONNECTIONS"
        padding="none"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Round Robin</span>
            <Toggle
              aria-label="Round Robin"
              size="sm"
              checked={providerStrategy === "round-robin"}
              onChange={(enabled) => {
                const strategy = enabled ? "round-robin" : null;
                setProviderStrategy(strategy);
                if (enabled && !providerStickyLimit) setProviderStickyLimit("1");
                saveStrategy(strategy, enabled ? (providerStickyLimit || "1") : providerStickyLimit);
              }}
            />
            {providerStrategy === "round-robin" && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-muted">Sticky:</span>
                <input
                  type="number"
                  min={1}
                  value={providerStickyLimit}
                  onChange={(e) => { setProviderStickyLimit(e.target.value); saveStrategy("round-robin", e.target.value); }}
                  className="h-7 w-16 border border-w-10 bg-well px-2 font-mono text-[12px] text-foreground hover:border-w-16 focus:border-w-40 focus:outline-none"
                />
              </div>
            )}
          </div>
        }
      >
        {connections.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={isOAuth ? "lock" : "key"}
              title="No connections"
              description="Add a connection to start routing requests through this provider."
            >
              <div className="flex flex-wrap justify-center gap-2">
                {loginProviderId && (
                  <WebLoginButton providerId={loginProviderId} onConnected={fetch_} />
                )}
                <Button size="sm" icon="add" onClick={() => setShowAddModal(true)}>Add Connection</Button>
              </div>
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="max-h-[500px] overflow-auto">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th>Priority</th>
                    <th>Connection</th>
                    <th>Status</th>
                    <th>Agents</th>
                    <th>Proxy</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {connections.map((conn, idx) => (
                    <ConnectionRow
                      key={conn.id}
                      connection={conn}
                      proxyPools={proxyPools}
                      isOAuth={isOAuth}
                      isFirst={idx === 0}
                      isLast={idx === connections.length - 1}
                      onMoveUp={() => handleSwapPriority(idx, idx - 1)}
                      onMoveDown={() => handleSwapPriority(idx, idx + 1)}
                      onToggleActive={(isActive) => handleToggleActive(conn.id, isActive)}
                      onUpdateProxy={(poolId) => handleUpdateProxy(conn.id, poolId)}
                      onEdit={() => { setSelectedConnection(conn); setShowEditModal(true); }}
                      onDelete={() => handleDelete(conn.id)}
                      onUsageHours={() => setScheduleHoursConnection(conn)}
                      agentStatus={agentStatusByConnection.get(conn.id) || null}
                      onUpdateMaxAgents={(maxAgents) => handleUpdateMaxAgents(conn.id, maxAgents)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-w-8 p-3">
              <Button size="sm" icon="add" onClick={() => setShowAddModal(true)}>Add Connection</Button>
              {loginProviderId && (
                <WebLoginButton providerId={loginProviderId} onConnected={fetch_} />
              )}
            </div>
          </>
        )}
      </Card>

      <AddApiKeyModal
        isOpen={showAddModal}
        provider={providerId}
        proxyPools={proxyPools}
        onSave={handleSaveApiKey}
        onClose={() => setShowAddModal(false)}
      />
      <EditConnectionModal
        isOpen={showEditModal}
        connection={selectedConnection}
        proxyPools={proxyPools}
        onSave={handleUpdateConnection}
        onClose={() => setShowEditModal(false)}
      />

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

      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        variant="danger"
      />
    </>
  );
}

ConnectionsCard.propTypes = {
  providerId: PropTypes.string.isRequired,
  isOAuth: PropTypes.bool,
  loginProviderId: PropTypes.string,
};
