"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { getStatusVariant as getConnectionStatusVariant } from "@/shared/utils/connectionStatus";
import PropTypes from "prop-types";
import { Badge, Button, Toggle, Tooltip } from "@/shared/components/ui";
import RowMenu from "@/shared/components/RowMenu";
import { readableError } from "@/shared/utils/errorText";
import { formatAgo } from "@/shared/utils/format";
import { isOldError, parseMaxAgents } from "../utils";
import ScheduleBadge from "@/shared/components/ScheduleBadge";
import CooldownTimer from "./CooldownTimer";


export default function ConnectionRow({
  connection,
  proxyPools,
  isOAuth,
  isFirst,
  isLast,
  onMoveUp,
  onMoveDown,
  onToggleActive,
  onUpdateProxy,
  onEdit,
  onDelete,
  onUsageHours,
  oneByOneStatus = null,
  autoPing = null,
  usageLimits = null,
  selected = false,
  onToggleSelect = null,
  agentStatus = null,
  onUpdateMaxAgents = null,
  showProxyColumn = true,
}) {
  const [showProxyDropdown, setShowProxyDropdown] = useState(false);
  const [updatingProxy, setUpdatingProxy] = useState(false);
  const proxyDropdownRef = useRef(null);
  const proxyBtnRef = useRef(null);
  const [proxyDropdownStyle, setProxyDropdownStyle] = useState(null);

  const proxyPoolMap = new Map((proxyPools || []).map((pool) => [pool.id, pool]));
  const boundProxyPoolId = connection.providerSpecificData?.proxyPoolId || null;
  const boundProxyPool = boundProxyPoolId ? proxyPoolMap.get(boundProxyPoolId) : null;
  const hasLegacyProxy = connection.providerSpecificData?.connectionProxyEnabled === true && !!connection.providerSpecificData?.connectionProxyUrl;
  const hasAnyProxy = !!boundProxyPoolId || hasLegacyProxy;
  const proxyDisplayText = boundProxyPool
    ? `Pool: ${boundProxyPool.name}`
    : boundProxyPoolId
      ? `Pool: ${boundProxyPoolId} (inactive/missing)`
      : hasLegacyProxy
        ? `Legacy: ${connection.providerSpecificData?.connectionProxyUrl}`
        : "";
  let maskedProxyUrl = "";
  if (boundProxyPool?.proxyUrl || connection.providerSpecificData?.connectionProxyUrl) {
    const rawProxyUrl = boundProxyPool?.proxyUrl || connection.providerSpecificData?.connectionProxyUrl;
    try {
      const parsed = new URL(rawProxyUrl);
      maskedProxyUrl = `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
    } catch {
      maskedProxyUrl = rawProxyUrl;
    }
  }

  const noProxyText = boundProxyPool?.noProxy || connection.providerSpecificData?.connectionNoProxy || "";

  let proxyBadgeVariant = "default";
  if (boundProxyPool?.isActive === true) {
    proxyBadgeVariant = "highlight";
  } else if (boundProxyPoolId || hasLegacyProxy) {
    proxyBadgeVariant = "danger";
  }

  const toggleProxyDropdown = () => {
    if (showProxyDropdown) {
      setShowProxyDropdown(false);
      return;
    }
    const rect = proxyBtnRef.current?.getBoundingClientRect();
    if (!rect) {
      setShowProxyDropdown(true);
      return;
    }
    const estimatedHeight = ((proxyPools?.length || 0) + 1) * 34 + 8;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    setProxyDropdownStyle({
      position: "fixed",
      right: window.innerWidth - rect.right,
      ...(flipUp
        ? { bottom: window.innerHeight - rect.top + 4, maxHeight: Math.max(rect.top - 8, 120) }
        : { top: rect.bottom + 4, maxHeight: Math.max(spaceBelow - 8, 120) }),
    });
    setShowProxyDropdown(true);
  };

  useEffect(() => {
    if (!showProxyDropdown) return;
    const handleClick = (e) => {
      if (
        proxyDropdownRef.current?.contains(e.target) ||
        proxyBtnRef.current?.contains(e.target)
      ) return;
      setShowProxyDropdown(false);
    };
    const close = () => setShowProxyDropdown(false);
    document.addEventListener("mousedown", handleClick);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [showProxyDropdown]);

  const handleSelectProxy = async (poolId) => {
    setUpdatingProxy(true);
    try {
      await onUpdateProxy(poolId === "__none__" ? null : poolId);
    } finally {
      setUpdatingProxy(false);
      setShowProxyDropdown(false);
    }
  };

  const rowAuthType = connection.authType || (isOAuth ? "oauth" : "apikey");
  const isOAuthConnection = rowAuthType === "oauth";
  const isCookieConnection = rowAuthType === "cookie";
  const isLeaseConnection = rowAuthType === "mcode-lease";
  const authIcon = isLeaseConnection ? "desktop_windows" : isCookieConnection ? "cookie" : isOAuthConnection ? "lock" : "key";
  const authLabel = isLeaseConnection ? "Desktop Lease" : isOAuthConnection ? "OAuth" : isCookieConnection ? "Cookie" : "API Key";
  const displayName = connection.name?.trim()
    || connection.email?.trim()
    || connection.displayName?.trim()
    || (isLeaseConnection ? "Desktop Lease" : isOAuthConnection ? "OAuth Account" : isCookieConnection ? "Cookie Account" : "API Key");
  const secondaryDisplayName = connection.name?.trim() && connection.email?.trim() && connection.name.trim() !== connection.email.trim()
    ? connection.email.trim()
    : connection.name?.trim() && connection.displayName?.trim() && connection.name.trim() !== connection.displayName.trim()
      ? connection.displayName.trim()
      : null;

  const [isCooldown, setIsCooldown] = useState(false);
  const [editingAgents, setEditingAgents] = useState(false);
  const [agentsInput, setAgentsInput] = useState("");
  const [agentsError, setAgentsError] = useState("");
  const [savingAgents, setSavingAgents] = useState(false);

  const modelLockUntil = Object.entries(connection)
    .filter(([k]) => k.startsWith("modelLock_"))
    .map(([, v]) => v)
    .filter(v => !!v)
    .sort()[0] || null;

  useEffect(() => {
    const checkCooldown = () => {
      const until = Object.entries(connection)
        .filter(([k]) => k.startsWith("modelLock_"))
        .map(([, v]) => v)
        .filter(v => v && new Date(v).getTime() > Date.now())
        .sort()[0] || null;
      setIsCooldown(!!until);
    };

    checkCooldown();
    const interval = modelLockUntil ? setInterval(checkCooldown, 1000) : null;
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [modelLockUntil]);

  const effectiveStatus = (connection.testStatus === "unavailable" && !isCooldown)
    ? "active"
    : connection.testStatus;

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

  const getOneByOneVariant = () => {
    if (!oneByOneStatus) return "default";
    if (oneByOneStatus.state === "success") return "highlight";
    if (oneByOneStatus.state === "failed") return "danger";
    if (oneByOneStatus.state === "testing") return "info";
    return "default";
  };

  const getOneByOneLabel = () => {
    if (!oneByOneStatus) return null;
    if (oneByOneStatus.state === "queued") return "queued";
    if (oneByOneStatus.state === "testing") return "testing";
    if (oneByOneStatus.state === "success") return "success";
    if (oneByOneStatus.state === "failed") return oneByOneStatus.error ? `failed: ${oneByOneStatus.error}` : "failed";
    return null;
  };

  return (
    <tr className={connection.isActive === false ? "opacity-60" : undefined}>
      {onToggleSelect && (
        <td className="w-8 pr-0">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(connection.id)}
            className="size-3.5 accent-foreground"
            aria-label={`Select connection ${displayName}`}
          />
        </td>
      )}
      <td className="w-20">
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
          <div className="flex flex-col font-mono text-[11px] text-muted">
            <span>#{connection.priority}</span>
            {connection.globalPriority ? <span>Auto: {connection.globalPriority}</span> : null}
          </div>
        </div>
      </td>
      <td>
        <div className="flex min-w-0 items-start gap-2">
          <span className="material-symbols-outlined mt-0.5 shrink-0 text-[16px] text-icon">{authIcon}</span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-foreground" title={displayName}>{displayName}</p>
            {secondaryDisplayName && (
              <p className="truncate text-[11px] text-muted" title={secondaryDisplayName}>{secondaryDisplayName}</p>
            )}
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
              <Badge variant="default" size="sm">{authLabel}</Badge>
              {connection.budget && (
                <Badge
                  variant={connection.budget.remainingUsd <= 0 ? "danger" : connection.budget.remainingUsd < connection.budget.budgetUsd * 0.1 ? "warning" : "highlight"}
                  size="sm"
                >
                  <Tooltip text={`Estimate: $${connection.budget.budgetUsd.toFixed(2)} entered ${new Date(connection.budget.since).toLocaleString()}, $${connection.budget.spentUsd.toFixed(2)} used since (${connection.budget.requests} requests, list price)`}>
                    <span className="font-mono">${Math.max(0, connection.budget.remainingUsd).toFixed(2)} left</span>
                  </Tooltip>
                </Badge>
              )}
              {getOneByOneLabel() && (
                <Badge variant={getOneByOneVariant()} size="sm">
                  {getOneByOneLabel()}
                </Badge>
              )}
            </div>
            {connection.lastError && connection.isActive !== false && (
              <p className={`mt-1 max-w-[360px] truncate text-[12px] ${errorOld ? "text-muted" : "text-danger"}`} title={connection.lastError}>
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
      {showProxyColumn && (
      <td>
        {hasAnyProxy ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center gap-1.5">
              <Badge variant={proxyBadgeVariant} size="sm">Proxy</Badge>
              <span className="max-w-[220px] truncate text-[11px] text-muted" title={proxyDisplayText}>{proxyDisplayText}</span>
            </div>
            {maskedProxyUrl && (
              <code className="w-fit max-w-[240px] truncate border border-w-10 bg-well px-1 font-mono text-[11px] text-w-70" title={maskedProxyUrl}>
                {maskedProxyUrl}
              </code>
            )}
            {noProxyText && (
              <span className="max-w-[260px] truncate text-[11px] text-muted" title={noProxyText}>
                no_proxy: {noProxyText}
              </span>
            )}
          </div>
        ) : (
          <span className="text-[12px] text-faint">-</span>
        )}
      </td>
      )}
      <td>
        <div className="flex items-center justify-end gap-0.5">
          {(proxyPools || []).length > 0 && (
            <div>
              <Button
                ref={proxyBtnRef}
                size="xs"
                variant="ghost"
                icon="lan"
                loading={updatingProxy}
                onClick={toggleProxyDropdown}
                disabled={updatingProxy}
                title="Proxy pool"
                aria-label="Proxy pool"
                className={hasAnyProxy ? "text-highlight" : undefined}
              />
              {showProxyDropdown && createPortal(
                <div
                  ref={proxyDropdownRef}
                  style={proxyDropdownStyle}
                  className="z-50 min-w-[160px] max-w-[78vw] overflow-y-auto border border-w-10 bg-surface-2 py-1 shadow-[var(--shadow-popup)]"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectProxy("__none__")}
                    className={`flex h-[30px] w-full items-center px-3 text-left text-[13px] hover:bg-w-5 ${!boundProxyPoolId ? "text-foreground" : "text-w-90"}`}
                  >
                    None
                  </button>
                  {(proxyPools || []).map((pool) => (
                    <button
                      key={pool.id}
                      type="button"
                      onClick={() => handleSelectProxy(pool.id)}
                      className={`flex h-[30px] w-full items-center px-3 text-left text-[13px] hover:bg-w-5 ${boundProxyPoolId === pool.id ? "text-foreground" : "text-w-90"}`}
                    >
                      {pool.name}
                    </button>
                  ))}
                </div>,
                document.body
              )}
            </div>
          )}
          <RowMenu
            label={`More actions for ${displayName}`}
            items={[
              { label: "Usage hours", icon: "schedule", onClick: onUsageHours, active: connection.usageSchedule?.enabled === true },
              usageLimits && { label: "Usage limits", icon: "speed", onClick: usageLimits.onConfigure, active: usageLimits.isActive },
              autoPing && { label: "Auto-ping", icon: "bolt", onClick: autoPing.onConfigure, active: autoPing.isActive },
              { label: "Edit", icon: "edit", onClick: onEdit },
              { label: "Delete", icon: "delete", onClick: onDelete, danger: true },
            ]}
          />
          <Toggle
            size="sm"
            aria-label={`Use ${displayName}`}
            checked={connection.isActive ?? true}
            onChange={onToggleActive}
            title={(connection.isActive ?? true) ? "Disable connection" : "Enable connection"}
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
    modelLockUntil: PropTypes.string,
    testStatus: PropTypes.string,
    isActive: PropTypes.bool,
    lastError: PropTypes.string,
    priority: PropTypes.number,
    globalPriority: PropTypes.number,
  }).isRequired,
  proxyPools: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
    proxyUrl: PropTypes.string,
    noProxy: PropTypes.string,
    isActive: PropTypes.bool,
  })),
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
  oneByOneStatus: PropTypes.shape({
    state: PropTypes.string,
    error: PropTypes.string,
  }),
  autoPing: PropTypes.shape({
    isActive: PropTypes.bool,
    provider: PropTypes.string,
    reactiveOn: PropTypes.bool,
    scheduleOn: PropTypes.bool,
    scheduleSummary: PropTypes.string,
    onConfigure: PropTypes.func,
  }),
  usageLimits: PropTypes.shape({
    isActive: PropTypes.bool,
    onConfigure: PropTypes.func,
  }),
  selected: PropTypes.bool,
  onToggleSelect: PropTypes.func,
  agentStatus: PropTypes.shape({
    running: PropTypes.number,
    max: PropTypes.number,
  }),
  onUpdateMaxAgents: PropTypes.func,
  showProxyColumn: PropTypes.bool,
};
