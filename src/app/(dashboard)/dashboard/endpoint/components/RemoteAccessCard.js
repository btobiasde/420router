"use client";

import { useState } from "react";
import { Button, Input, Toggle } from "@/shared/components/ui";
import SecurityWarning from "./SecurityWarning";
import Tooltip from "./Tooltip";

const ROW = "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-w-5 px-4 py-2.5 last:border-b-0";

function Dot({ tone }) {
  const color = tone === "ok" ? "bg-highlight" : tone === "warn" ? "bg-warning" : tone === "error" ? "bg-danger" : "bg-w-20";
  return <span className={`size-1.5 shrink-0 ${color}`} aria-hidden="true" />;
}

function RowActions({ children }) {
  return <div className="flex shrink-0 items-center gap-1.5">{children}</div>;
}

export default function RemoteAccessCard({
  copied,
  copy,
  tunnelEnabled,
  tunnelLoading,
  tunnelReachable,
  tunnelEverReachable,
  tunnelChecking,
  tunnelUrl,
  tunnelPublicUrl,
  tunnelProgress,
  tunnelStatus,
  setShowEnableTunnelModal,
  setShowDisableTunnelModal,
  setTunnelLoading,
  setTunnelProgress,
  setTunnelChecking,
  setTunnelStatus,
  tsEnabled,
  tsLoading,
  tsReachable,
  tsEverReachable,
  tsConnecting,
  tsUrl,
  tsProgress,
  tsStatus,
  tsAuthUrl,
  tsAuthLabel,
  handleOpenTsModal,
  setShowDisableTsModal,
  setTsLoading,
  setTsConnecting,
  setTsProgress,
  handleConnectTailscale,
  clearUserAuth,
  nbStatus,
  nbInstalling,
  nbLoading,
  nbConnecting,
  handleInstallNetbird,
  setNbShowModal,
  setNbShowDisableModal,
  isLoginUnsafe,
  unsafeReason,
  requireApiKey,
  requireLogin,
  hasPassword,
  tunnelDashboardAccess,
  handleTunnelDashboardAccess,
}) {
  const tunnelState = tunnelEnabled && !tunnelLoading
    ? (tunnelReachable ? "ok" : "warn")
    : tunnelLoading || tunnelChecking ? "warn" : tunnelStatus?.type === "error" ? "error" : "off";
  const tsState = tsEnabled && !tsLoading && !tsConnecting
    ? (tsReachable ? "ok" : "warn")
    : (tsLoading || tsConnecting) ? "warn" : tsStatus?.type === "error" ? "error" : "off";
  const nbState = nbStatus === null ? "warn" : !nbStatus.installed ? "off" : nbStatus.connected ? "ok" : "off";
  const tunnelBase = tunnelPublicUrl || tunnelUrl;
  const [open, setOpen] = useState(false);
  const tunnelLabel = tunnelEnabled && !tunnelLoading
    ? (tunnelReachable ? "Tunnel on" : "Tunnel reconnecting")
    : tunnelLoading || tunnelChecking
      ? "Tunnel checking"
      : "Tunnel off";
  const tsLabel = tsEnabled && !tsLoading && !tsConnecting
    ? (tsReachable ? "Tailscale on" : "Tailscale reconnecting")
    : tsLoading || tsConnecting
      ? "Tailscale connecting"
      : "Tailscale off";
  const nbLabel = nbStatus === null
    ? "NetBird checking"
    : !nbStatus.installed
      ? "NetBird not installed"
      : nbStatus.connected
        ? "NetBird on"
        : "NetBird off";
  const summary = `${tunnelLabel}, ${tsLabel}, ${nbLabel}`;

  return (
    <section className="border border-w-10 bg-background">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-11 w-full items-center gap-3 px-4 py-1.5 text-left transition-[background-color,color] duration-150 ease-terminal hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">public</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[11px] font-medium uppercase leading-4 tracking-[0.02em] text-w-90">/ Remote access</span>
          <span className="block truncate text-[12px] text-muted">{summary}</span>
        </span>
        <span className="material-symbols-outlined text-[18px] text-muted" aria-hidden="true">{open ? "expand_more" : "chevron_right"}</span>
      </button>
      {open && (
      <div className="border-t border-w-10">
      <div className="flex flex-col">
        <div className={ROW}>
          <Dot tone={tunnelState} />
          <span className="w-20 shrink-0 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Tunnel</span>
          {tunnelEnabled && !tunnelLoading && tunnelReachable ? (
            <>
              <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-w-90" title={`${tunnelBase}/v1`}>{tunnelBase}/v1</code>
              <RowActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon={copied === "tunnel_url" ? "check" : "content_copy"}
                  aria-label="Copy tunnel URL"
                  onClick={() => copy(`${tunnelBase}/v1`, "tunnel_url")}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Disable tunnel"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => setShowDisableTunnelModal(true)}
                />
              </RowActions>
            </>
          ) : tunnelEnabled && !tunnelLoading ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-warning">{tunnelEverReachable ? "Reconnecting" : "Checking"}</span>
              <RowActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Disable tunnel"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => setShowDisableTunnelModal(true)}
                />
              </RowActions>
            </>
          ) : tunnelLoading ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-warning">{tunnelProgress || "Creating tunnel..."}</span>
              <RowActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Stop tunnel"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => { setTunnelLoading(false); setTunnelProgress(""); }}
                />
              </RowActions>
            </>
          ) : tunnelStatus?.type === "error" ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-danger">{tunnelStatus.message}</span>
              <RowActions>
                <Button variant="secondary" size="xs" icon="cloud_upload" onClick={() => setShowEnableTunnelModal(true)}>Enable</Button>
              </RowActions>
            </>
          ) : tunnelChecking ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted">Checking</span>
              <RowActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Stop tunnel check"
                  onClick={() => setTunnelChecking(false)}
                />
              </RowActions>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 font-mono text-[12px] text-muted">Off</span>
              <RowActions>
                <Button
                  variant="secondary"
                  size="xs"
                  icon="cloud_upload"
                  onClick={() => {
                    if (isLoginUnsafe) {
                      setTunnelStatus({ type: "error", message: `Security required: ${unsafeReason}` });
                      return;
                    }
                    if (!requireApiKey) {
                      setTunnelStatus({ type: "error", message: "Security required: Enable \"Require API key\" before activating the tunnel." });
                      return;
                    }
                    setShowEnableTunnelModal(true);
                  }}
                >
                  Enable
                </Button>
              </RowActions>
            </>
          )}
        </div>

        <div className={ROW}>
          <Dot tone={tsState} />
          <span className="w-20 shrink-0 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Tailscale</span>
          {tsEnabled && !tsLoading && tsReachable ? (
            <>
              <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-w-90" title={`${tsUrl}/v1`}>{tsUrl}/v1</code>
              <RowActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon={copied === "ts_url" ? "check" : "content_copy"}
                  aria-label="Copy Tailscale URL"
                  onClick={() => copy(`${tsUrl}/v1`, "ts_url")}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Disable Tailscale"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => setShowDisableTsModal(true)}
                />
              </RowActions>
            </>
          ) : tsEnabled && !tsLoading ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-warning">{tsEverReachable ? "Reconnecting" : "Checking"}</span>
              <RowActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Disable Tailscale"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => setShowDisableTsModal(true)}
                />
              </RowActions>
            </>
          ) : (tsLoading || tsConnecting) ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-warning">{tsProgress || "Connecting..."}</span>
              <RowActions>
                {tsAuthUrl && (
                  <Button
                    variant="secondary"
                    size="xs"
                    icon="open_in_new"
                    onClick={() => window.open(tsAuthUrl, "tailscale_auth", "width=600,height=700,noopener,noreferrer")}
                  >
                    {tsAuthLabel || "Open"}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Stop Tailscale"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => { setTsLoading(false); setTsConnecting(false); setTsProgress(""); clearUserAuth?.(); }}
                />
              </RowActions>
            </>
          ) : tsStatus?.type === "error" ? (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-danger">{tsStatus.message}</span>
              <RowActions>
                <Button variant="secondary" size="xs" icon="vpn_lock" onClick={handleOpenTsModal}>Enable</Button>
              </RowActions>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 font-mono text-[12px] text-muted">Off</span>
              <RowActions>
                <Button
                  variant="secondary"
                  size="xs"
                  icon="vpn_lock"
                  onClick={() => {
                    if (isLoginUnsafe) {
                      setTunnelStatus?.({ type: "error", message: `Security required: ${unsafeReason}` });
                      return;
                    }
                    handleOpenTsModal();
                  }}
                >
                  Enable
                </Button>
              </RowActions>
            </>
          )}
        </div>

        <div className={ROW}>
          <Dot tone={nbState} />
          <span className="w-20 shrink-0 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">NetBird</span>
          {nbStatus === null ? (
            <span className="min-w-0 flex-1 font-mono text-[12px] text-muted">Checking</span>
          ) : !nbStatus.installed ? (
            <>
              <span className="min-w-0 flex-1 font-mono text-[12px] text-muted">Not installed</span>
              <RowActions>
                <Button variant="secondary" size="xs" icon="download" loading={nbInstalling} onClick={handleInstallNetbird}>Install</Button>
              </RowActions>
            </>
          ) : nbStatus.connected ? (
            <>
              <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-w-90" title={nbStatus.endpointUrl || ""}>{nbStatus.endpointUrl || "-"}</code>
              <RowActions>
                <span className="whitespace-nowrap font-mono text-[11px] text-muted">Peers {nbStatus.peersConnected}/{nbStatus.peersTotal}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon={copied === "nb_url" ? "check" : "content_copy"}
                  aria-label="Copy NetBird URL"
                  onClick={() => copy(nbStatus.endpointUrl, "nb_url")}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="power_settings_new"
                  aria-label="Disconnect NetBird"
                  className="hover:bg-danger-soft hover:text-danger"
                  onClick={() => setNbShowDisableModal(true)}
                />
              </RowActions>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 font-mono text-[12px] text-muted">Not connected</span>
              <RowActions>
                <Button variant="secondary" size="xs" icon="vpn_lock" loading={nbConnecting || nbLoading} onClick={() => setNbShowModal(true)}>Connect</Button>
              </RowActions>
            </>
          )}
        </div>
      </div>

      {(isLoginUnsafe && !tunnelEnabled && !tsEnabled) || (tunnelEnabled || tsEnabled) ? (
        <div className="flex flex-col gap-2 border-t border-w-8 p-4">
          {isLoginUnsafe && !tunnelEnabled && !tsEnabled && (
            <SecurityWarning
              message={unsafeReason}
              action={{ label: "Open settings", href: "/dashboard/profile?section=security" }}
            />
          )}
          {(tunnelEnabled || tsEnabled) && (
            <>
              {!requireApiKey && (
                <SecurityWarning
                  message="Require API key is disabled - your endpoint is publicly accessible without authentication."
                  action={{ label: "Enable", href: "#require-api-key" }}
                />
              )}
              {(!requireLogin || !hasPassword) && (
                <SecurityWarning
                  message={
                    !requireLogin
                      ? "Require login is disabled - anyone can access your dashboard via tunnel."
                      : "Dashboard uses the default password - change it in Profile settings."
                  }
                  action={{
                    label: !requireLogin ? "Enable" : "Change password",
                    href: "/dashboard/profile?section=security",
                  }}
                />
              )}
              <div className="flex items-center gap-3 pt-1">
                <Toggle
                  checked={tunnelDashboardAccess}
                  onChange={() => handleTunnelDashboardAccess(!tunnelDashboardAccess)}
                  aria-label="Allow dashboard access via tunnel"
                />
                <div className="flex items-center gap-1.5">
                  <p className="text-[13px] font-medium text-foreground">Allow dashboard access via tunnel</p>
                  <Tooltip text="When enabled, the dashboard can be accessed through your tunnel or Tailscale URL (login still required). When disabled, dashboard access via tunnel/Tailscale is completely blocked." />
                </div>
              </div>
            </>
          )}
        </div>
      ) : null}
      </div>
      )}
    </section>
  );
}
