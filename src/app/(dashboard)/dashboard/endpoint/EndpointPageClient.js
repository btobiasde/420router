"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import PropTypes from "prop-types";
import { Card, Button, Input, Modal, Toggle, ConfirmModal, Badge, EmptyState, Spinner, Skeleton, PageHeader, SegmentedControl, Crosshairs } from "@/shared/components/ui";
import RemoteAccessCard from "./components/RemoteAccessCard";
import { useNotificationStore } from "@/store/notificationStore";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { formatAgo, formatDateTime, formatInt } from "@/shared/utils/format.js";
import {
  TUNNEL_BENEFITS,
  TUNNEL_PING_INTERVAL_MS,
  TUNNEL_PING_MAX_MS,
  STATUS_POLL_FAST_MS,
  REACHABLE_MISS_THRESHOLD,
  CLIENT_PING_FAST_MS,
} from "./endpointConstants";
import { clientPingUrl, clientPingAny } from "./endpointPing";
import useSettingsStore from "@/store/settingsStore";
import { primeJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";
import ApiKeyForceControls from "./components/ApiKeyForceControls";
import ApiKeyPromptControls from "./components/ApiKeyPromptControls";
import ApiKeyRateLimit from "./components/ApiKeyRateLimit";
import StatusAlert from "./components/StatusAlert";
import Tooltip from "./components/Tooltip";
import SecurityWarning from "./components/SecurityWarning";
import KeyAccessControls from "./components/KeyAccessControls";
import ShareLinksPanel from "./components/ShareLinksPanel";
import RowMenu from "@/shared/components/RowMenu";
import lazyDialog from "@/shared/components/lazyDialog";

const ShareLinkModal = lazyDialog(() => import("@/app/share/ShareLinkModal.js"));
const DEFAULT_CURL_MODEL = "cc/claude-sonnet-5";
const KEY_TABS = [
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
];

const formatKeyDate = (iso) => formatDateTime(iso);

function EndpointSkeleton() {
  return (
    <div className="flex flex-col gap-10">
      <div className="border border-w-10 bg-surface">
        <div className="flex h-11 items-center border-b border-w-8 px-4">
          <Skeleton className="h-3 w-28" />
        </div>
        <div className="p-4">
          <div className="flex flex-col divide-y divide-w-10 border border-w-10 md:flex-row md:items-center md:divide-x md:divide-y-0">
            <div className="flex h-10 min-w-0 flex-1 items-center gap-2 px-3">
              <Skeleton className="h-3 w-12 shrink-0" />
              <Skeleton className="h-8 min-w-0 flex-1" />
              <Skeleton className="size-7 shrink-0" />
            </div>
            <div className="flex h-10 shrink-0 items-center gap-2 px-3">
              <Skeleton className="h-3 w-16 shrink-0" />
              <Skeleton className="h-8 w-36" />
            </div>
            <div className="flex h-10 shrink-0 items-center gap-2 px-3">
              <Skeleton className="h-3 w-20 shrink-0" />
              <Skeleton className="h-8 w-32" />
            </div>
            <div className="flex h-10 shrink-0 items-center gap-2 px-3">
              <Skeleton className="h-3 w-16 shrink-0" />
              <Skeleton className="h-8 w-32" />
            </div>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-[30px] w-44" />
        <div className="border border-w-10 bg-surface">
          <div className="flex h-9 items-center gap-6 border-b border-w-10 bg-w-5 px-4">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="ml-auto h-3 w-12" />
          </div>
          {[0, 1].map((row) => (
            <div key={row} className="flex h-16 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-64 max-w-full" />
              </div>
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-5 w-16" />
              <Skeleton className="size-6" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function APIPageClient({ machineId }) {
  const peek = usePeekJson();
  const [cachedKeys] = useState(() => peek("/api/keys")?.keys);
  const [keys, setKeys] = useState(cachedKeys || []);
  const [loading, setLoading] = useState(!cachedKeys);
  const [keyTab, setKeyTab] = useState("active");
  const [showAddModal, setShowAddModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState(null);
  const [confirmState, setConfirmState] = useState(null);

  const [requireApiKey, setRequireApiKey] = useState(false);
  const [requireLogin, setRequireLogin] = useState(true);
  const [hasPassword, setHasPassword] = useState(true);
 const [tunnelDashboardAccess, setTunnelDashboardAccess] = useState(false);

 // Cloudflare Tunnel state
  const [tunnelChecking, setTunnelChecking] = useState(true);
  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [tunnelReachable, setTunnelReachable] = useState(false);
  const [tunnelUrl, setTunnelUrl] = useState("");
  const [tunnelPublicUrl, setTunnelPublicUrl] = useState("");
  const [tunnelLoading, setTunnelLoading] = useState(false);
  const [tunnelProgress, setTunnelProgress] = useState("");
  const [tunnelStatus, setTunnelStatus] = useState(null);
  const [showEnableTunnelModal, setShowEnableTunnelModal] = useState(false);
  const [showDisableTunnelModal, setShowDisableTunnelModal] = useState(false);

  // Tailscale state
  const [tsEnabled, setTsEnabled] = useState(false);
  const [tsReachable, setTsReachable] = useState(false);
  const [tsUrl, setTsUrl] = useState("");
  const [tsLoading, setTsLoading] = useState(false);
  const [tsProgress, setTsProgress] = useState("");
  const [tsStatus, setTsStatus] = useState(null);
  const [tsAuthUrl, setTsAuthUrl] = useState("");
  const [tsAuthLabel, setTsAuthLabel] = useState("");
  const [tsInstalled, setTsInstalled] = useState(null); // null=checking, true/false
  const [tsInstalling, setTsInstalling] = useState(false);
  const [tsInstallLog, setTsInstallLog] = useState([]);
  const [tsSudoPassword, setTsSudoPassword] = useState("");
  const [tsConnecting, setTsConnecting] = useState(false);
  const [showTsModal, setShowTsModal] = useState(false);
  const [showDisableTsModal, setShowDisableTsModal] = useState(false);
  const tsLogRef = useRef(null);

  // NetBird state
  const [nbStatus, setNbStatus] = useState(null);
  const [nbLoading, setNbLoading] = useState(false);
  const [nbInstalling, setNbInstalling] = useState(false);
  const [nbConnecting, setNbConnecting] = useState(false);
  const [nbShowModal, setNbShowModal] = useState(false);
  const [nbShowDisableModal, setNbShowDisableModal] = useState(false);
  const [nbSetupKey, setNbSetupKey] = useState("");
  const [nbHostname, setNbHostname] = useState("420router");
  const [nbManagementUrl, setNbManagementUrl] = useState("");
  const [nbSudoPassword, setNbSudoPassword] = useState("");

  // Debounce reachable=false: server may briefly return false during background refresh.
  // Only flip UI to "reconnecting" after N consecutive misses to avoid spinner flicker.
  const tunnelMissRef = useRef(0);
  const tsMissRef = useRef(0);
  // Browser-side reachable cache (independent of backend DNS quirks)
  const tunnelClientReachableRef = useRef(false);
  const tsClientReachableRef = useRef(false);
  // Track whether reachable=true was ever observed in this session.
  // Distinguishes "Checking..." (initial cold cache) from "Reconnecting..." (lost connection).
  const tunnelEverReachableRef = useRef(false);
  const tsEverReachableRef = useRef(false);
  const [tunnelEverReachable, setTunnelEverReachable] = useState(false);
  const [tsEverReachable, setTsEverReachable] = useState(false);

  // API key visibility toggle state
  const [visibleKeys, setVisibleKeys] = useState(new Set());

  // Client-side local/remote detection (UI hint only, not a security gate)
  const [isRemoteHost, setIsRemoteHost] = useState(false);
  useEffect(() => {
    if (typeof window !== "undefined")
      setIsRemoteHost(!["localhost", "127.0.0.1", "::1"].includes(window.location.hostname));
  }, []);

  const { copied, copy } = useCopyToClipboard();
  const notify = useNotificationStore();
  const [shareKey, setShareKey] = useState(null);
  const [shareLinks, setShareLinks] = useState({ status: "loading", items: [] });

  const loadShareLinks = useCallback(async () => {
    try {
      const res = await fetch("/api/access/share-links", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setShareLinks({ status: "hidden", items: [] });
        return;
      }
      const body = await res.json();
      if (!res.ok) throw new Error();
      setShareLinks({ status: "ready", items: body.data?.items || [] });
    } catch {
      setShareLinks((prev) => ({ status: "error", items: prev.items }));
    }
  }, []);
  const [actionModal, setActionModal] = useState(null);

  // Security gate: block remote exposure while dashboard uses default password or login is off.
  const isLoginUnsafe = !requireLogin || !hasPassword;
  const unsafeReason = !requireLogin
    ? "Enable \"Require login\" and set a custom password before activating the tunnel."
    : "Change the default dashboard password before activating the tunnel.";

  // Auto-scroll install log
  useEffect(() => {
    if (tsLogRef.current) tsLogRef.current.scrollTop = tsLogRef.current.scrollHeight;
  }, [tsInstallLog]);

  useEffect(() => {
    fetchData();
    loadSettings();
    loadNetbirdStatus();
  }, []);

  useEffect(() => {
    const timer = setTimeout(loadShareLinks, 0);
    return () => clearTimeout(timer);
  }, [loadShareLinks]);

  // Status poll: only while degraded (not yet reachable). Stop once healthy to avoid spam.
  // Visibility re-check: refresh once when tab becomes visible.
  useEffect(() => {
    const anyEnabled = tunnelEnabled || tsEnabled;
    if (!anyEnabled) return;
    const tunnelHealthy = !tunnelEnabled || tunnelReachable;
    const tsHealthy = !tsEnabled || tsReachable;
    const allHealthy = tunnelHealthy && tsHealthy;
    const onVisible = () => { if (!document.hidden) syncTunnelStatus(); };
    document.addEventListener("visibilitychange", onVisible);
    if (allHealthy) return () => document.removeEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => { if (!document.hidden) syncTunnelStatus(); }, STATUS_POLL_FAST_MS);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [tunnelEnabled, tsEnabled, tunnelReachable, tsReachable]);

  // Browser-side periodic ping: probes tunnel/tailscale URLs directly so UI stays
  // "reachable" even when backend DNS (1.1.1.1) hiccups on *.ts.net or *.trycloudflare.com.
  // Adaptive: slow when healthy, fast when degraded; pause when tab hidden.
  useEffect(() => {
    const probeBoth = async () => {
      if (document.hidden) return;
      if (tunnelEnabled && (tunnelUrl || tunnelPublicUrl)) {
        const ok = await clientPingAny(tunnelPublicUrl, tunnelUrl);
        tunnelClientReachableRef.current = ok;
        if (ok) { tunnelMissRef.current = 0; setTunnelReachable(true); if (!tunnelEverReachableRef.current) { tunnelEverReachableRef.current = true; setTunnelEverReachable(true); } }
        else { tunnelMissRef.current += 1; if (tunnelMissRef.current >= REACHABLE_MISS_THRESHOLD) setTunnelReachable(false); }
      } else {
        tunnelClientReachableRef.current = false;
      }
      if (tsEnabled && tsUrl) {
        const ok = await clientPingUrl(tsUrl);
        tsClientReachableRef.current = ok;
        if (ok) { tsMissRef.current = 0; setTsReachable(true); if (!tsEverReachableRef.current) { tsEverReachableRef.current = true; setTsEverReachable(true); } }
        else { tsMissRef.current += 1; if (tsMissRef.current >= REACHABLE_MISS_THRESHOLD) setTsReachable(false); }
      } else {
        tsClientReachableRef.current = false;
      }
    };
    const anyEnabled = (tunnelEnabled && (tunnelUrl || tunnelPublicUrl)) || (tsEnabled && tsUrl);
    if (!anyEnabled) return;
    probeBoth();
    const tunnelHealthy = !tunnelEnabled || tunnelReachable;
    const tsHealthy = !tsEnabled || tsReachable;
    if (tunnelHealthy && tsHealthy) return;
    const id = setInterval(probeBoth, CLIENT_PING_FAST_MS);
    return () => clearInterval(id);
  }, [tunnelEnabled, tunnelUrl, tunnelPublicUrl, tsEnabled, tsUrl, tunnelReachable, tsReachable]);

  // Client-side reachable only (server no longer probes; watchdog handles backend health).
  // Miss-debounce: only flip to false after N consecutive misses.
  const updateReachable = useCallback((_unused, clientRef, missRef, setter, everRef, everSetter) => {
    const reachable = clientRef.current;
    if (reachable) {
      missRef.current = 0;
      setter(true);
      if (!everRef.current) {
        everRef.current = true;
        everSetter(true);
      }
    } else {
      missRef.current += 1;
      if (missRef.current >= REACHABLE_MISS_THRESHOLD) setter(false);
    }
  }, []);

  // Trust user intent (settingsEnabled): UI stays "enabled" while watchdog restarts process
  const syncTunnelStatus = async () => {
    try {
      const statusRes = await fetch("/api/tunnel/status", { cache: "no-store" });
      if (!statusRes.ok) return;
      const data = await statusRes.json();
      const tEnabled = data.tunnel?.settingsEnabled ?? data.tunnel?.enabled ?? false;
      const tUrl = data.tunnel?.tunnelUrl || "";
      setTunnelUrl(tUrl);
      setTunnelPublicUrl(data.tunnel?.publicUrl || "");
      setTunnelEnabled(tEnabled);
      updateReachable(null, tunnelClientReachableRef, tunnelMissRef, setTunnelReachable, tunnelEverReachableRef, setTunnelEverReachable);

      const tsEn = data.tailscale?.settingsEnabled ?? data.tailscale?.enabled ?? false;
      const tsUrlVal = data.tailscale?.tunnelUrl || "";
      setTsUrl(tsUrlVal);
      setTsEnabled(tsEn);
      updateReachable(null, tsClientReachableRef, tsMissRef, setTsReachable, tsEverReachableRef, setTsEverReachable);
    } catch { /* ignore poll errors */ }
  };

  const loadSettings = async () => {
    setTunnelChecking(true);
    try {
      const [settingsData, statusRes] = await Promise.all([
        useSettingsStore.getState().fetchSettings(),
        fetch("/api/tunnel/status", { cache: "no-store" })
      ]);
      if (settingsData) {
        setRequireApiKey(settingsData.requireApiKey || false);
        setRequireLogin(settingsData.requireLogin !== false);
        setHasPassword(settingsData.hasPassword || false);
        setTunnelDashboardAccess(settingsData.tunnelDashboardAccess || false);
      }
      if (statusRes.ok) {
        const data = await statusRes.json();
        const tEnabled = data.tunnel?.settingsEnabled ?? data.tunnel?.enabled ?? false;
        const tUrl = data.tunnel?.tunnelUrl || "";
        setTunnelUrl(tUrl);
        setTunnelPublicUrl(data.tunnel?.publicUrl || "");
        setTunnelEnabled(tEnabled);
        updateReachable(null, tunnelClientReachableRef, tunnelMissRef, setTunnelReachable, tunnelEverReachableRef, setTunnelEverReachable);

        const tsEn = data.tailscale?.settingsEnabled ?? data.tailscale?.enabled ?? false;
        const tsUrlVal = data.tailscale?.tunnelUrl || "";
        setTsUrl(tsUrlVal);
        setTsEnabled(tsEn);
        updateReachable(null, tsClientReachableRef, tsMissRef, setTsReachable, tsEverReachableRef, setTsEverReachable);
      }
    } catch (error) {
      console.error("Error loading settings:", error);
    } finally {
      setTunnelChecking(false);
    }
  };

  const loadNetbirdStatus = async () => {
    try {
      const res = await fetch("/api/tunnel/netbird-status", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      setNbStatus(res.ok && json?.success && json.data ? json.data : { installed: false, connected: false, unavailable: true });
    } catch {
      setNbStatus({ installed: false, connected: false, unavailable: true });
    }
  };

  const handleTunnelDashboardAccess = async (value) => {
    try {
      const updated = await useSettingsStore.getState().patchSettings({ tunnelDashboardAccess: value });
      if (updated) setTunnelDashboardAccess(value);
    } catch (error) {
      console.error("Error updating tunnelDashboardAccess:", error);
      notify.error("Failed to update setting");
    }
  };

  const handleRequireApiKey = async (value) => {
    try {
      const updated = await useSettingsStore.getState().patchSettings({ requireApiKey: value });
      if (updated) setRequireApiKey(value);
    } catch (error) {
      console.error("Error updating requireApiKey:", error);
      notify.error("Failed to update setting");
    }
  };

  const fetchData = async () => {
    try {
      const fetchKeys = async () => {
        const res = await fetch("/api/keys");
        if (!res.ok) return [];
        const data = await res.json();
        primeJson("/api/keys", data);
        return data.keys || [];
      };

      let existing = await fetchKeys();
      // Auto-provision a default key for first-time users so the endpoint works out of the box.
      if (existing.length === 0) {
        try {
          const createRes = await fetch("/api/keys", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Default Key" }),
          });
          if (createRes.ok) existing = await fetchKeys();
        } catch { /* fall through to empty render */ }
      }
      setKeys(existing);
    } catch (error) {
      console.error("Error fetching data:", error);
      notify.error("Failed to load API keys");
    } finally {
      setLoading(false);
    }
  };

  // u2500u2500u2500 Cloudflare Tunnel handlers
  // Ping tunnel health until reachable. Race multiple URLs (shortlink + direct) - 1 OK is enough.
  const pingTunnelHealth = async (...urls) => {
    setTunnelLoading(true);
    setTunnelProgress("Waiting for tunnel ready...");
    const targets = urls.filter(Boolean).map((u) => `${u}/api/health`);
    const start = Date.now();
    while (Date.now() - start < TUNNEL_PING_MAX_MS) {
      await new Promise((r) => setTimeout(r, TUNNEL_PING_INTERVAL_MS));
      const ok = await Promise.any(targets.map(async (h) => {
        const p = await fetch(h, { mode: "cors", cache: "no-store" });
        if (p.ok) return true;
        throw new Error("not ready");
      })).catch(() => false);
      if (ok) {
        setTunnelEnabled(true);
        setTunnelLoading(false);
        setTunnelProgress("");
        return true;
      }
      // Every 5 pings (~10s), check if backend process still alive
      if ((Date.now() - start) % 10000 < TUNNEL_PING_INTERVAL_MS) {
        try {
          const statusRes = await fetch("/api/tunnel/status");
          if (statusRes.ok) {
            const status = await statusRes.json();
            if (!status.tunnel?.enabled) {
              setTunnelStatus({ type: "error", message: "Tunnel process stopped unexpectedly." });
              setTunnelLoading(false);
              setTunnelProgress("");
              return false;
            }
          }
        } catch { /* ignore */ }
      }
    }
    setTunnelStatus({ type: "error", message: "Tunnel created but not reachable. Please try again." });
    setTunnelLoading(false);
    setTunnelProgress("");
    return false;
  };

  const handleEnableTunnel = async () => {
    setShowEnableTunnelModal(false);
    setTunnelLoading(true);
    setTunnelStatus(null);
    setTunnelProgress("Creating tunnel...");

    // Poll download progress while enable request is pending
    let polling = true;
    const pollProgress = async () => {
      while (polling) {
        try {
          const r = await fetch("/api/tunnel/status");
          if (r.ok) {
            const s = await r.json();
            if (s.download?.downloading) {
              setTunnelProgress(`Downloading cloudflared... ${s.download.progress}%`);
            } else if (polling) {
              setTunnelProgress("Creating tunnel...");
            }
          }
        } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, 1000));
      }
    };
    pollProgress();

    try {
      const res = await fetch("/api/tunnel/enable", { method: "POST" });
      polling = false;
      const data = await res.json();
      if (!res.ok) {
        setTunnelStatus({ type: "error", message: data.error || "Failed to enable tunnel" });
        return;
      }

      const url = data.tunnelUrl;
      if (!url) {
        setTunnelStatus({ type: "error", message: "No tunnel URL returned" });
        return;
      }

      setTunnelUrl(url);
      setTunnelPublicUrl(data.publicUrl || "");
      await pingTunnelHealth(data.publicUrl, url);
    } catch (error) {
      setTunnelStatus({ type: "error", message: error.message });
    } finally {
      polling = false;
      setTunnelLoading(false);
      setTunnelProgress("");
    }
  };

  const handleDisableTunnel = async () => {
    setTunnelLoading(true);
    setTunnelStatus(null);
    try {
      const res = await fetch("/api/tunnel/disable", { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setTunnelEnabled(false);
        setTunnelUrl("");
        setShowDisableTunnelModal(false);
        setTunnelStatus({ type: "success", message: "Tunnel disabled" });
      } else {
        setTunnelStatus({ type: "error", message: data.error || "Failed to disable tunnel" });
      }
    } catch (error) {
      setTunnelStatus({ type: "error", message: error.message });
    } finally {
      setTunnelLoading(false);
    }
  };

  // u2500u2500u2500 Tailscale handlers
  const checkTailscaleInstalled = async () => {
    setTsInstalled(null);
    try {
      const res = await fetch("/api/tunnel/tailscale-check");
      if (res.ok) {
        const data = await res.json();
        setTsInstalled(data.installed);
        return data;
      }
    } catch { /* ignore */ }
    setTsInstalled(false);
    return { installed: false };
  };

  const handleInstallTailscale = async () => {
    setTsInstalling(true);
    setTsStatus(null);
    setTsInstallLog([]);
    try {
      const res = await fetch("/api/tunnel/tailscale-install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sudoPassword: tsSudoPassword }),
      });
      setTsSudoPassword("");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";
        for (const part of parts) {
          const lines = part.split("\n");
          let event = "progress";
          let data = null;
          for (const line of lines) {
            if (line.startsWith("event: ")) event = line.slice(7).trim();
            if (line.startsWith("data: ")) {
              try { data = JSON.parse(line.slice(6)); } catch { /* skip */ }
            }
          }
          if (!data) continue;
          if (event === "progress") {
            setTsInstallLog((prev) => [...prev.slice(-50), data.message]);
          } else if (event === "done") {
            setTsInstalled(true);
            setTsInstalling(false);
            setShowTsModal(false);
            handleConnectTailscale();
            return;
          } else if (event === "error") {
            setTsStatus({ type: "error", message: data.error || "Install failed" });
          }
        }
      }
    } catch (e) {
      setTsStatus({ type: "error", message: e.message });
    } finally {
      setTsInstalling(false);
    }
  };

  // Ping Tailscale health until reachable
  const pingTsHealth = async (url) => {
    setTsProgress("Waiting for Tailscale ready...");
    const healthUrl = `${url}/api/health`;
    const start = Date.now();
    while (Date.now() - start < TUNNEL_PING_MAX_MS) {
      await new Promise((r) => setTimeout(r, TUNNEL_PING_INTERVAL_MS));
      try {
        const ping = await fetch(healthUrl, { mode: "no-cors", cache: "no-store" });
        if (ping.ok || ping.type === "opaque") return true;
      } catch { /* not ready yet */ }
    }
    return false;
  };

  // Show inline login button instead of auto-opening popup (browsers block popups
  // opened after async work because the user gesture is lost).
  const requestUserAuth = (url, label) => {
    setTsAuthUrl(url);
    setTsAuthLabel(label);
  };

  const clearUserAuth = () => {
    setTsAuthUrl("");
    setTsAuthLabel("");
  };

  const handleConnectTailscale = async () => {
    setShowTsModal(false);
    setTsConnecting(true);
    setTsLoading(true);
    setTsStatus(null);
    setTsProgress("Connecting...");
    clearUserAuth();
    try {
      const res = await fetch("/api/tunnel/tailscale-enable", { method: "POST" });
      const data = await res.json();

      if (res.ok && data.success) {
        setTsUrl(data.tunnelUrl || "");
        const reachable = await pingTsHealth(data.tunnelUrl);
        setTsEnabled(true);
        setTsStatus(reachable ? null : { type: "warning", message: "Connected but not reachable yet." });
        return;
      }

      if (data.needsLogin && data.authUrl) {
        requestUserAuth(data.authUrl, "Open Login Page");
        setTsProgress("Login required - click \"Open Login Page\" to continue");
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 3000));
          try {
            const r2 = await fetch("/api/tunnel/tailscale-check");
            if (r2.ok) {
              const check = await r2.json();
              if (check.loggedIn) {
                clearUserAuth();
                setTsProgress("Starting funnel...");
                const res2 = await fetch("/api/tunnel/tailscale-enable", { method: "POST" });
                const data2 = await res2.json();
                if (res2.ok && data2.success) {
                  setTsUrl(data2.tunnelUrl || "");
                  const ok2 = await pingTsHealth(data2.tunnelUrl);
                  setTsEnabled(true);
                  setTsStatus(ok2 ? null : { type: "warning", message: "Connected but not reachable yet." });
                } else if (data2.funnelNotEnabled && data2.enableUrl) {
                  await pollFunnelEnable(data2.enableUrl);
                } else {
                  setTsStatus({ type: "error", message: data2.error || "Failed to start funnel" });
                }
                return;
              }
            }
          } catch { /* retry */ }
        }
        clearUserAuth();
        setTsStatus({ type: "error", message: "Login timed out. Please try again." });
        return;
      }

      if (data.funnelNotEnabled && data.enableUrl) {
        await pollFunnelEnable(data.enableUrl);
        return;
      }

      setTsStatus({ type: "error", message: data.error || "Failed to connect" });
    } catch (error) {
      setTsStatus({ type: "error", message: error.message });
    } finally {
      setTsLoading(false);
      setTsConnecting(false);
      setTsProgress("");
      clearUserAuth();
    }
  };

  const pollFunnelEnable = async (enableUrl) => {
    requestUserAuth(enableUrl, "Open Funnel Settings");
    setTsProgress("Click \"Open Funnel Settings\" to enable Funnel...");
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const res = await fetch("/api/tunnel/tailscale-enable", { method: "POST" });
        const data = await res.json();
        if (res.ok && data.success) {
          clearUserAuth();
          setTsUrl(data.tunnelUrl || "");
          const ok3 = await pingTsHealth(data.tunnelUrl);
          setTsEnabled(true);
          setTsStatus(ok3 ? null : { type: "warning", message: "Connected but not reachable yet." });
          return;
        }
        if (data.funnelNotEnabled) continue;
        if (data.error) {
          clearUserAuth();
          setTsStatus({ type: "error", message: data.error });
          return;
        }
      } catch { /* retry */ }
    }
    clearUserAuth();
    setTsStatus({ type: "error", message: "Timed out waiting for Funnel to be enabled." });
  };

  const handleDisableTailscale = async () => {
    setTsLoading(true);
    setTsStatus(null);
    try {
      const res = await fetch("/api/tunnel/tailscale-disable", { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setTsEnabled(false);
        setTsUrl("");
        setShowDisableTsModal(false);
        setTsStatus({ type: "success", message: "Tailscale disabled" });
      } else {
        setTsStatus({ type: "error", message: data.error || "Failed to disable Tailscale" });
      }
    } catch (e) {
      setTsStatus({ type: "error", message: e.message });
    } finally {
      setTsLoading(false);
    }
  };

  // ─── NetBird handlers
  const handleInstallNetbird = async () => {
    setNbInstalling(true);
    try {
      const res = await fetch("/api/tunnel/netbird-install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sudoPassword: nbSudoPassword }),
      });
      setNbSudoPassword("");
      const json = await res.json();
      if (json.success) {
        notify.success("NetBird installed");
        await loadNetbirdStatus();
      } else {
        notify.error(json.message || "Failed to install NetBird");
      }
    } catch (e) {
      notify.error(e.message || "Failed to install NetBird");
    } finally {
      setNbInstalling(false);
    }
  };

  const handleConnectNetbird = async () => {
    if (!nbSetupKey.trim()) {
      notify.error("Setup key is required");
      return;
    }
    setNbConnecting(true);
    try {
      const res = await fetch("/api/tunnel/netbird-enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupKey: nbSetupKey,
          hostname: nbHostname,
          managementUrl: nbManagementUrl,
        }),
      });
      const json = await res.json();
      if (json.success) {
        notify.success("NetBird connected");
        setNbShowModal(false);
        setNbSetupKey("");
        await loadNetbirdStatus();
      } else {
        notify.error(json.message || "Failed to connect NetBird");
      }
    } catch (e) {
      notify.error(e.message || "Failed to connect NetBird");
    } finally {
      setNbConnecting(false);
    }
  };

  const handleDisableNetbird = async () => {
    setNbLoading(true);
    try {
      const res = await fetch("/api/tunnel/netbird-disable", { method: "POST" });
      const json = await res.json();
      if (json.success) {
        notify.success("NetBird disconnected");
        setNbShowDisableModal(false);
        await loadNetbirdStatus();
      } else {
        notify.error(json.message || "Failed to disconnect NetBird");
      }
    } catch (e) {
      notify.error(e.message || "Failed to disconnect NetBird");
    } finally {
      setNbLoading(false);
    }
  };

  const handleOpenTsModal = async () => {
    setTsStatus(null);
    setTsInstallLog([]);
    const data = await checkTailscaleInstalled();
    if (data?.installed && data?.hasCachedPassword) {
      handleConnectTailscale();
    } else {
      setShowTsModal(true);
    }
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) return;

    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newKeyName }),
      });
      const data = await res.json();

      if (res.ok) {
        setCreatedKey(data.key);
        await fetchData();
        setNewKeyName("");
        setShowAddModal(false);
      } else {
        notify.error(data.error || "Failed to create key");
      }
    } catch (error) {
      console.error("Error creating key:", error);
      notify.error("Failed to create key");
    }
  };

  const handleDeleteKey = async (id) => {
    setConfirmState({
      title: "Delete API Key",
      message: "Delete this API key?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/keys/${id}`, { method: "DELETE" });
          if (res.ok) {
            setKeys(keys.filter((k) => k.id !== id));
            setVisibleKeys(prev => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          } else {
            notify.error("Failed to delete key");
          }
        } catch (error) {
          console.error("Error deleting key:", error);
          notify.error("Failed to delete key");
        }
      }
    });
  };

  const handleKeyForceSave = useCallback(async (id, patch) => {
    try {
      const res = await fetch(`/api/keys/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        setKeys((prev) => prev.map((k) => (k.id === id ? { ...k, ...data.key } : k)));
        return true;
      }
      return false;
    } catch (error) {
      console.error("Error updating key force settings:", error);
      notify.error("Failed to update key settings");
      return false;
    }
  }, []);

  const handleToggleKey = async (id, isActive) => {
    try {
      const res = await fetch(`/api/keys/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setKeys(prev => prev.map(k => k.id === id ? { ...k, isActive } : k));
      } else {
        notify.error("Failed to update key");
      }
    } catch (error) {
      console.error("Error toggling key:", error);
      notify.error("Failed to update key");
    }
  };

  // Save a key's access (restricted flag + allow list).
  const handleUpdateKeyAccess = async (id, access) => {
    try {
      const res = await fetch(`/api/keys/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.key) {
        setKeys(prev => prev.map(k => k.id === id ? { ...k, access: data.key.access } : k));
      } else {
        notify.error(data.error || "Failed to update key access");
      }
    } catch (error) {
      console.error("Error updating key access:", error);
      notify.error("Failed to update key access");
    }
  };

  const maskKey = (fullKey) => {
    if (!fullKey || fullKey.length <= 16) return fullKey || "";
    return `${fullKey.slice(0, 8)}...${fullKey.slice(-4)}`;
  };

  const toggleKeyVisibility = (keyId) => {
    setVisibleKeys(prev => {
      const next = new Set(prev);
      if (next.has(keyId)) next.delete(keyId);
      else next.add(keyId);
      return next;
    });
  };

  const [baseUrl, setBaseUrl] = useState("/v1");

  // Hydration fix: Only access window on client side
  useEffect(() => {
    if (typeof window !== "undefined") {
      setBaseUrl(`${window.location.origin}/v1`);
    }
  }, []);

  const currentEndpoint = baseUrl;
  const openaiBaseUrl = currentEndpoint;
  const anthropicBaseUrl = baseUrl.replace(/\/v1$/, "");
  const createdCurl = createdKey
    ? `curl ${openaiBaseUrl}/chat/completions \\\n  -H "Authorization: Bearer ${createdKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${DEFAULT_CURL_MODEL}","messages":[{"role":"user","content":"Hello"}]}'`
    : "";
  const activeKeys = keys.filter((key) => key.isActive !== false);
  const pausedKeys = keys.filter((key) => key.isActive === false);
  const [keyQuery, setKeyQuery] = useState("");
  const canShare = shareLinks.status !== "hidden";
  const liveLinks = shareLinks.items.filter((item) => item.status === "active" || item.status === "paused");
  const sharedKeyIds = new Set(liveLinks.map((item) => item.apiKeyId));
  const keyNeedle = keyQuery.trim().toLowerCase();
  const tabKeys = keyTab === "active" ? activeKeys : pausedKeys;
  const filteredKeys = keyNeedle
    ? tabKeys.filter((key) => String(key.name || "").toLowerCase().includes(keyNeedle))
    : tabKeys;

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <PageHeader
        title="API keys"
        description="Base URLs and the API keys that can call this router."
        count={loading ? undefined : keys.length}
        actions={
          <Button size="sm" icon="add" onClick={() => setShowAddModal(true)}>
            Create key
          </Button>
        }
      />
      {loading ? (
        <EndpointSkeleton />
      ) : (
      <div className="flex flex-col gap-10">
      <section aria-label="API endpoint" className="relative flex flex-col gap-px border border-w-10 bg-w-10 md:grid md:grid-cols-2">
        <Crosshairs corners={["tl", "br"]} />
        <div className="flex min-w-0 flex-col gap-1.5 bg-surface px-4 py-4">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">OpenAI-compatible base URL</span>
          <div className="flex min-w-0 items-stretch gap-1.5">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap border border-w-10 bg-well px-2.5 py-1.5 font-mono text-[13px] leading-5 text-foreground">{openaiBaseUrl}</code>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              icon={copied === "openai_base" ? "check" : "content_copy"}
              aria-label="Copy OpenAI-compatible base URL"
              onClick={() => copy(openaiBaseUrl, "openai_base")}
            />
          </div>
          <p className="text-[12px] text-muted">Add the path for your client, for example /chat/completions.</p>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 bg-surface px-4 py-4">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Anthropic-compatible base URL</span>
          <div className="flex min-w-0 items-stretch gap-1.5">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap border border-w-10 bg-well px-2.5 py-1.5 font-mono text-[13px] leading-5 text-foreground">{anthropicBaseUrl}</code>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              icon={copied === "anthropic_base" ? "check" : "content_copy"}
              aria-label="Copy Anthropic-compatible base URL"
              onClick={() => copy(anthropicBaseUrl, "anthropic_base")}
            />
          </div>
          <p className="text-[12px] text-muted">Claude clients add /v1/messages to this URL. Do not add /v1 here.</p>
        </div>
      </section>

      <section id="require-api-key" className="flex flex-col gap-3">
        <Card
          padding="none"
          title="API keys"
          icon="vpn_key"
          subtitle="Requests without a valid key are rejected"
          action={
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-foreground">Require API key</span>
              <Toggle
                checked={requireApiKey}
                onChange={() => handleRequireApiKey(!requireApiKey)}
                aria-label="Require API key"
              />
            </div>
          }
        >
          <div className="flex flex-col gap-3 p-4">
            {isRemoteHost && !requireApiKey && (
              <SecurityWarning message="Endpoint is exposed without an API key." />
            )}

            {keys.length === 0 ? (
              <EmptyState
                icon="vpn_key"
                title="No API keys yet"
                description="Create your first API key to get started."
                action={<Button icon="add" onClick={() => setShowAddModal(true)}>Create key</Button>}
              />
            ) : (
              <>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <SegmentedControl options={KEY_TABS} value={keyTab} onChange={setKeyTab} className="self-start" />
                  {keys.length > 8 && (
                    <Input
                      icon="search"
                      value={keyQuery}
                      onChange={(e) => setKeyQuery(e.target.value)}
                      placeholder="Search keys..."
                      aria-label="Search keys"
                      className="w-full sm:w-56"
                    />
                  )}
                </div>
                {filteredKeys.length === 0 ? (
                  <EmptyState
                    icon="vpn_key"
                    title={keyNeedle ? "No matching keys" : keyTab === "active" ? "No active keys" : "No paused keys"}
                    description={keyNeedle ? `No keys match "${keyQuery.trim()}".` : keyTab === "active" ? "Create a new key or resume a paused one." : "Paused keys are kept here until you resume or delete them."}
                    action={keyNeedle ? <Button variant="secondary" size="sm" onClick={() => setKeyQuery("")}>Clear search</Button> : undefined}
                  />
                ) : (
          <div className="overflow-x-auto border border-w-10 bg-surface">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Limits</th>
                  <th>Last used</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th className="text-right"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {filteredKeys.map((key) => {
                  const isActive = key.isActive !== false;
                  const visible = visibleKeys.has(key.id);
                  const access = key.access || { restricted: false, allow: [] };
                  const effortCount = (key.forceRules || []).filter((row) => row?.effort).length;
                  const hasLimits = access.restricted || Number.isInteger(key.requestLimit) || Boolean(key.forceModel) || effortCount > 0;
                  return (
                    <tr key={key.id}>
                      <td className="min-w-[260px]">
                        <div className="flex flex-col gap-0.5">
                          <span className="flex items-center gap-2 text-[13px] font-medium leading-5 text-foreground">
                            {key.name}
                            {sharedKeyIds.has(key.id) && (
                              <button type="button" aria-label={`Show the share link of ${key.name}`} onClick={() => setShareKey(key)} className="transition-ui hover:opacity-80">
                                <Badge size="sm" icon="link">Shared</Badge>
                              </button>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <code className="font-mono text-xs tracking-[0.02em] text-w-70 break-all">
                              {visible ? key.key : maskKey(key.key)}
                            </code>
                            <button
                              type="button"
                              onClick={() => toggleKeyVisibility(key.id)}
                              className="text-muted hover:text-foreground shrink-0 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
                              title={visible ? "Hide key" : "Show key"}
                              aria-label={visible ? "Hide key" : "Show key"}
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                {visible ? "visibility_off" : "visibility"}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => copy(key.key, key.id)}
                              className="text-muted hover:text-foreground shrink-0 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
                              title="Copy key"
                              aria-label="Copy key"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                {copied === key.id ? "check" : "content_copy"}
                              </span>
                            </button>
                          </div>
                          <KeyAccessControls
                            apiKey={key}
                            showToggle={false}
                            onChange={(next) => handleUpdateKeyAccess(key.id, next)}
                            onRequestRestrict={() => {}}
                          />
                        </div>
                      </td>
                      <td>
                        {hasLimits ? (
                          <div className="flex flex-wrap items-center gap-1">
                            {access.restricted && <Badge variant="warning" size="sm">restricted</Badge>}
                            {Number.isInteger(key.requestLimit) && (
                              <Badge variant="neutral" size="sm">{formatInt(key.requestLimit)}/min</Badge>
                            )}
                            {key.forceModel && (
                              <Badge variant="neutral" size="sm" className="normal-case">model {key.forceModel}</Badge>
                            )}
                            {effortCount > 0 && (
                              <Badge variant="neutral" size="sm">{effortCount} effort</Badge>
                            )}
                          </div>
                        ) : (
                          <span className="text-[12px] text-muted">-</span>
                        )}
                      </td>
                      <td className="font-mono text-[12px] text-muted whitespace-nowrap">
                        {key.lastUsed ? formatAgo(key.lastUsed) : "-"}
                      </td>
                      <td className="font-mono text-[12px] text-label whitespace-nowrap">
                        {formatKeyDate(key.createdAt)}
                      </td>
                      <td>
                        <Badge variant={isActive ? "success" : "warning"} dot>
                          {isActive ? "Active" : "Paused"}
                        </Badge>
                      </td>
                      <td className="text-right">
                        <RowMenu
                          label={`Actions for ${key.name}`}
                          items={[
                            { label: "Copy key", icon: "content_copy", onClick: () => copy(key.key, key.id) },
                            { label: visible ? "Hide key" : "Reveal key", icon: visible ? "visibility_off" : "visibility", onClick: () => toggleKeyVisibility(key.id) },
                            canShare && { label: "Share link", icon: "link", onClick: () => setShareKey(key) },
                            { label: "Model / Effort", icon: "tune", onClick: () => setActionModal({ type: "force", keyId: key.id }) },
                            { label: "Instructions", icon: "chat", onClick: () => setActionModal({ type: "prompt", keyId: key.id }) },
                            { label: "Rate limit", icon: "speed", onClick: () => setActionModal({ type: "rate", keyId: key.id }) },
                            access.restricted
                              ? { label: "Remove restriction", icon: "lock_open", onClick: () => handleUpdateKeyAccess(key.id, { restricted: false, allow: access.allow || [] }) }
                              : {
                                label: "Restrict access",
                                icon: "lock",
                                onClick: () => setConfirmState({
                                  title: "Restrict API Key",
                                  message: `Restrict API key "${key.name}"?\n\nIt will only be able to call the combos and models you add. Until you add one, it can call nothing.`,
                                  onConfirm: async () => {
                                    setConfirmState(null);
                                    handleUpdateKeyAccess(key.id, { restricted: true, allow: access.allow || [] });
                                  },
                                }),
                              },
                            isActive
                              ? {
                                label: "Pause key",
                                icon: "pause",
                                danger: true,
                                onClick: () => setConfirmState({
                                  title: "Pause API Key",
                                  message: `Pause API key "${key.name}"?\n\nThis key will stop working immediately but can be resumed later.`,
                                  onConfirm: async () => {
                                    setConfirmState(null);
                                    handleToggleKey(key.id, false);
                                  },
                                }),
                              }
                              : { label: "Resume key", icon: "play_arrow", onClick: () => handleToggleKey(key.id, true) },
                            { label: "Delete key", icon: "delete", danger: true, onClick: () => handleDeleteKey(key.id) },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
                )}
              </>
            )}
          </div>
        </Card>
      </section>

      {canShare && (
        <section aria-label="Share links" className="flex flex-col gap-3">
          <Card
            padding="none"
            title="Share links"
            icon="link"
            subtitle={liveLinks.length ? `${liveLinks.length} active share link${liveLinks.length === 1 ? "" : "s"}` : "Share a key with a read-only view"}
          >
            <div className="p-4">
              <ShareLinksPanel items={shareLinks.items} status={shareLinks.status} onReload={loadShareLinks} onManage={setShareKey} />
            </div>
          </Card>
        </section>
      )}

      <RemoteAccessCard
        copied={copied}
        copy={copy}
        tunnelEnabled={tunnelEnabled}
        tunnelLoading={tunnelLoading}
        tunnelReachable={tunnelReachable}
        tunnelEverReachable={tunnelEverReachable}
        tunnelChecking={tunnelChecking}
        tunnelUrl={tunnelUrl}
        tunnelPublicUrl={tunnelPublicUrl}
        tunnelProgress={tunnelProgress}
        tunnelStatus={tunnelStatus}
        setShowEnableTunnelModal={setShowEnableTunnelModal}
        setShowDisableTunnelModal={setShowDisableTunnelModal}
        setTunnelLoading={setTunnelLoading}
        setTunnelProgress={setTunnelProgress}
        setTunnelChecking={setTunnelChecking}
        setTunnelStatus={setTunnelStatus}
        tsEnabled={tsEnabled}
        tsLoading={tsLoading}
        tsReachable={tsReachable}
        tsEverReachable={tsEverReachable}
        tsConnecting={tsConnecting}
        tsUrl={tsUrl}
        tsProgress={tsProgress}
        tsStatus={tsStatus}
        tsAuthUrl={tsAuthUrl}
        tsAuthLabel={tsAuthLabel}
        handleOpenTsModal={handleOpenTsModal}
        setShowDisableTsModal={setShowDisableTsModal}
        setTsLoading={setTsLoading}
        setTsConnecting={setTsConnecting}
        setTsProgress={setTsProgress}
        clearUserAuth={clearUserAuth}
        nbStatus={nbStatus}
        nbInstalling={nbInstalling}
        nbLoading={nbLoading}
        nbConnecting={nbConnecting}
        handleInstallNetbird={handleInstallNetbird}
        setNbShowModal={setNbShowModal}
        setNbShowDisableModal={setNbShowDisableModal}
        isLoginUnsafe={isLoginUnsafe}
        unsafeReason={unsafeReason}
        requireApiKey={requireApiKey}
        requireLogin={requireLogin}
        hasPassword={hasPassword}
        tunnelDashboardAccess={tunnelDashboardAccess}
        handleTunnelDashboardAccess={handleTunnelDashboardAccess}
      />
      </div>
      )}

      {(() => {
        const target = actionModal ? keys.find((k) => k.id === actionModal.keyId) : null;
        if (!target) return null;
        const close = () => setActionModal(null);
        const save = (patch) => handleKeyForceSave(target.id, patch);
        if (actionModal.type === "force") {
          return <ApiKeyForceControls key={target.id} apiKey={target} onSave={save} open onClose={close} />;
        }
        if (actionModal.type === "prompt") {
          return <ApiKeyPromptControls key={target.id} apiKey={target} onSave={save} open onClose={close} />;
        }
        return <ApiKeyRateLimit key={target.id} apiKey={target} onSave={save} open onClose={close} />;
      })()}

      <ShareLinkModal isOpen={!!shareKey} onClose={() => setShareKey(null)} apiKey={shareKey} onChanged={loadShareLinks} />

      <Modal
        isOpen={showAddModal}
        title="Create API Key"
        onClose={() => {
          setShowAddModal(false);
          setNewKeyName("");
        }}
      >
        <div className="flex flex-col gap-4">
          <Input
            label="Key Name"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Production Key"
          />
          <div className="flex gap-2">
            <Button onClick={handleCreateKey} fullWidth disabled={!newKeyName.trim()}>
              Create
            </Button>
            <Button
              onClick={() => {
                setShowAddModal(false);
                setNewKeyName("");
              }}
              variant="ghost"
              fullWidth
            >
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={!!createdKey}
        title="API Key Created"
        onClose={() => setCreatedKey(null)}
      >
        <div className="flex flex-col gap-4">
          <div className="border border-warning/30 bg-warning-soft p-4">
            <p className="text-[13px] text-warning mb-1 font-medium">
              Save this key now
            </p>
            <p className="text-[12px] text-warning">
              Store this key securely. You can view or copy it later from the API Keys list.
            </p>
          </div>
          <div className="flex gap-2">
            <Input
              value={createdKey || ""}
              readOnly
              aria-label="New API key"
              inputClassName="font-mono text-[12px]"
              className="flex-1 min-w-0"
            />
            <Button
              variant="secondary"
              icon={copied === "created_key" ? "check" : "content_copy"}
              onClick={() => copy(createdKey, "created_key")}
            >
              {copied === "created_key" ? "Copied!" : "Copy"}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">curl example</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={copied === "created_curl" ? "check" : "content_copy"}
                onClick={() => copy(createdCurl, "created_curl")}
              >
                {copied === "created_curl" ? "Copied" : "Copy"}
              </Button>
            </div>
            <pre className="overflow-x-auto border border-w-10 bg-well p-3">
              <code className="whitespace-pre font-mono text-[12px] leading-relaxed text-foreground">{createdCurl}</code>
            </pre>
          </div>
          <Button onClick={() => setCreatedKey(null)} fullWidth>
            Done
          </Button>
        </div>
      </Modal>

      <Modal
        isOpen={showEnableTunnelModal}
        title="Enable Tunnel"
        onClose={() => setShowEnableTunnelModal(false)}
      >
        <div className="flex flex-col gap-4">
          <div className="border border-w-10 bg-w-5 p-4">
            <div className="flex items-start gap-3">
              <span className="material-symbols-outlined text-icon">cloud_upload</span>
              <div>
                <p className="text-[13px] text-foreground font-medium mb-1">
                  Cloudflare Tunnel
                </p>
                <p className="text-[12px] text-muted">
                  Expose your local 420router to the internet. No port forwarding, no static IP needed. Share endpoint URL with your team or use it in Cursor, Cline, and other AI tools from anywhere.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {TUNNEL_BENEFITS.map((benefit) => (
              <div key={benefit.title} className="flex flex-col items-center text-center p-3 border border-w-10 bg-well">
                <span className="material-symbols-outlined text-[18px] text-icon mb-1">{benefit.icon}</span>
                <p className="text-[12px] font-medium text-foreground">{benefit.title}</p>
                <p className="text-[11px] text-muted">{benefit.desc}</p>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-muted">
            Requires outbound port 7844 (TCP/UDP). Connection may take 10-30s.
          </p>

          <div className="flex gap-2">
            <Button onClick={handleEnableTunnel} fullWidth>
              Start Tunnel
            </Button>
            <Button onClick={() => setShowEnableTunnelModal(false)} variant="ghost" fullWidth>Cancel</Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showDisableTunnelModal}
        title="Disable Tunnel"
        onClose={() => !tunnelLoading && setShowDisableTunnelModal(false)}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-muted">The Cloudflare tunnel will be disconnected. Remote access via tunnel URL will stop working.</p>
          <div className="flex gap-2">
            <Button onClick={handleDisableTunnel} fullWidth loading={tunnelLoading} disabled={tunnelLoading} variant="danger">
              Disable
            </Button>
            <Button onClick={() => setShowDisableTunnelModal(false)} variant="ghost" fullWidth disabled={tunnelLoading}>Cancel</Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showTsModal}
        title="Tailscale Funnel"
        onClose={() => { if (!tsInstalling) { setShowTsModal(false); setTsSudoPassword(""); setTsStatus(null); } }}
      >
        <div className="flex flex-col gap-4">
          {tsInstalled === null && (
            <p className="text-[13px] text-muted flex items-center gap-2">
              <Spinner size="sm" />
              Checking...
            </p>
          )}

          {tsInstalled === false && !tsInstalling && (
            <div className="flex flex-col gap-3">
              <p className="text-[13px] text-muted">Tailscale is not installed. Install it to enable Funnel.</p>
              <div className="flex gap-2">
                <Button onClick={handleInstallTailscale} fullWidth>
                  Install Tailscale
                </Button>
                <Button onClick={() => setShowTsModal(false)} variant="ghost" fullWidth>Cancel</Button>
              </div>
            </div>
          )}

          {tsInstalling && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[13px] text-muted">
                <Spinner size="sm" />
                Installing Tailscale...
              </div>
              {tsInstallLog.length > 0 && (
                <div ref={tsLogRef} className="bg-well border border-w-10 p-2 max-h-40 overflow-y-auto font-mono text-[11px] text-muted">
                  {tsInstallLog.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tsInstalled === true && !tsInstalling && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 text-[13px] text-highlight">
                <span className="material-symbols-outlined text-[16px]">check_circle</span>
                Tailscale installed
              </div>
              <div className="flex gap-2">
                <Button
                  onClick={() => handleConnectTailscale()}
                  fullWidth
                >
                  Connect
                </Button>
                <Button onClick={() => setShowTsModal(false)} variant="ghost" fullWidth>Cancel</Button>
              </div>
            </div>
          )}

          {tsStatus && <StatusAlert status={tsStatus} />}
        </div>
      </Modal>

      <Modal
        isOpen={showDisableTsModal}
        title="Disable Tailscale"
        onClose={() => !tsLoading && setShowDisableTsModal(false)}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-muted">Tailscale Funnel will be stopped. Remote access via Tailscale URL will stop working.</p>
          <div className="flex gap-2">
            <Button onClick={handleDisableTailscale} fullWidth loading={tsLoading} disabled={tsLoading} variant="danger">
              Disable
            </Button>
            <Button onClick={() => setShowDisableTsModal(false)} variant="ghost" fullWidth disabled={tsLoading}>Cancel</Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={nbShowModal}
        title="Connect NetBird"
        onClose={() => { if (!nbConnecting) { setNbShowModal(false); setNbSetupKey(""); } }}
      >
        <div className="flex flex-col gap-4">
          <Input
            id="nb-setup-key"
            label="Setup key"
            type="password"
            value={nbSetupKey}
            onChange={(e) => setNbSetupKey(e.target.value)}
            placeholder="Setup key from the NetBird dashboard"
            autoComplete="off"
          />
          <Input
            id="nb-hostname"
            label="Hostname"
            value={nbHostname}
            onChange={(e) => setNbHostname(e.target.value)}
            placeholder="420router"
          />
          <Input
            id="nb-management-url"
            label="Management URL (optional)"
            value={nbManagementUrl}
            onChange={(e) => setNbManagementUrl(e.target.value)}
            placeholder="https://api.netbird.io"
          />
          <div className="flex gap-2">
            <Button onClick={handleConnectNetbird} fullWidth loading={nbConnecting} disabled={nbConnecting}>
              Connect
            </Button>
            <Button onClick={() => setNbShowModal(false)} variant="ghost" fullWidth disabled={nbConnecting}>Cancel</Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={nbShowDisableModal}
        title="Disconnect NetBird"
        onClose={() => !nbLoading && setNbShowDisableModal(false)}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-muted">NetBird will be disconnected. Remote access via the NetBird URL will stop working.</p>
          <div className="flex gap-2">
            <Button onClick={handleDisableNetbird} fullWidth loading={nbLoading} disabled={nbLoading} variant="danger">
              Disconnect
            </Button>
            <Button onClick={() => setNbShowDisableModal(false)} variant="ghost" fullWidth disabled={nbLoading}>Cancel</Button>
          </div>
        </div>
      </Modal>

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

APIPageClient.propTypes = {
  machineId: PropTypes.string.isRequired,
};
