"use client";

import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Input } from "@/shared/components/ui";
import Modal from "@/shared/components/Modal";
import { useTheme } from "@/shared/hooks/useTheme";
import { useHashTarget } from "@/shared/hooks/useHashTarget";
import { APP_CONFIG } from "@/shared/constants/config";
import { DEFAULT_CLAUDE_DISCORD_CONTENT } from "@/shared/services/claudeDiscordAlertModel";
import { DEFAULT_CODEX_DISCORD_CONTENT } from "@/shared/services/resetAlertModel";
import { useNotificationStore } from "@/store/notificationStore";
import { ID_PATTERN, SectionSkeleton } from "./settingsSections";
import { SETTINGS_SECTIONS, SettingsFrame } from "./SettingsNav";
import { webhookListError } from "./WebhookList";
import { SECTION_LOADERS, preloadSection } from "./sections/registry";

const DEFAULT_SAML_ISSUER = "urn:9router:sp";
const PRELOAD_DELAY_MS = 800;
const DEFAULT_PROXY = { outboundProxyEnabled: false, outboundProxyUrl: "", outboundNoProxy: "" };

const parseRoleList = (value) => String(value || "").split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean);

function sectionFromLocation() {
  if (typeof window === "undefined") return { section: "", discord: null };
  const params = new URLSearchParams(window.location.search);
  const asked = params.get("section") || (params.has("discord") ? "security" : "");
  const requested = asked === "system" ? "about" : asked;
  return { section: requested, discord: params.get("discord") };
}

function resolveSection(requested) {
  return SETTINGS_SECTIONS.some((item) => item.id === requested) ? requested : SETTINGS_SECTIONS[0].id;
}

function toDiscordForm(alerts, fallback) {
  const value = alerts || {};
  return {
    enabled: value.enabled === true,
    webhooks: value.webhooks || [],
    roleIds: value.roleIds || "",
    content: value.content || fallback,
  };
}

function applySettingsToForms(data) {
  const oidc = {
    authMode: data?.authMode || "password",
    oidcIssuerUrl: data?.oidcIssuerUrl || "",
    oidcClientId: data?.oidcClientId || "",
    oidcScopes: data?.oidcScopes || "openid profile email",
    oidcLoginLabel: data?.oidcLoginLabel || "Sign in with OIDC",
  };
  const saml = {
    samlEntryPoint: data?.samlEntryPoint || "",
    samlIssuer: data?.samlIssuer || DEFAULT_SAML_ISSUER,
    samlCert: data?.samlCert || "",
    samlLoginLabel: data?.samlLoginLabel || "Sign in with SAML SSO",
    samlAttributeEmail: data?.samlAttributeEmail || "email",
    samlAttributeName: data?.samlAttributeName || "name",
  };
  return {
    oidcForm: oidc,
    samlForm: saml,
    ssoTypeTab: data?.ssoType || "saml",
    expandSso: ["sso", "saml", "oidc", "both"].includes(data?.authMode),
    proxyForm: {
      outboundProxyEnabled: data?.outboundProxyEnabled === true,
      outboundProxyUrl: data?.outboundProxyUrl || "",
      outboundNoProxy: data?.outboundNoProxy || "",
    },
    discordForm: toDiscordForm(data?.claudeDiscordAlerts, DEFAULT_CLAUDE_DISCORD_CONTENT),
    codexForm: toDiscordForm(data?.codexDiscordAlerts, DEFAULT_CODEX_DISCORD_CONTENT),
  };
}

function discordConfigFromSettings(data) {
  return {
    enabled: data?.discordEnabled === true,
    clientId: data?.discordClientId || "",
    clientSecret: "",
    adminIds: Array.isArray(data?.discordAdminIds) ? data.discordAdminIds : [],
    configured: data?.discordConfigured === true,
    env: {
      clientId: data?.discordEnvOverride?.clientId === true,
      clientSecret: data?.discordEnvOverride?.clientSecret === true,
      adminIds: data?.discordEnvOverride?.adminIds === true,
    },
  };
}

const notify = {
  success: (message) => useNotificationStore.getState().success(message),
  error: (message) => useNotificationStore.getState().error(message),
};

const isOk = (res) => res.ok && res.ok !== false;

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

async function patchSettings(payload) {
  try {
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok ? await readJson(res) : null;
  } catch {
    return null;
  }
}

const AboutSection = lazy(SECTION_LOADERS.about);
const GeneralSection = lazy(SECTION_LOADERS.general);
const SecuritySection = lazy(SECTION_LOADERS.security);
const RoutingSection = lazy(SECTION_LOADERS.routing);
const NetworkSection = lazy(SECTION_LOADERS.network);
const NotificationsSection = lazy(SECTION_LOADERS.notifications);
const DataSection = lazy(SECTION_LOADERS.data);

export default function ProfilePage() {
  return (
    <Suspense fallback={<SettingsFrame><SectionSkeleton /></SettingsFrame>}>
      <SettingsPage />
    </Suspense>
  );
}

function SettingsPage() {
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const [section, setSection] = useState(() => resolveSection(sectionFromLocation().section));
  const { theme, setTheme } = useTheme();
  const [settings, setSettings] = useState({ fallbackStrategy: "fill-first" });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [passwords, setPasswords] = useState({ current: "", new: "", confirm: "" });
  const [passStatus, setPassStatus] = useState({ type: "", message: "" });
  const [passLoading, setPassLoading] = useState(false);
  const [dbLoading, setDbLoading] = useState(false);
  const [dbStatus, setDbStatus] = useState({ type: "", message: "" });
  const [dbAuth, setDbAuth] = useState({ open: false, mode: "", password: "" });
  const pendingImportRef = useRef(null);
  const [oidcForm, setOidcForm] = useState({
    authMode: "password",
    oidcIssuerUrl: "",
    oidcClientId: "",
    oidcScopes: "openid profile email",
    oidcLoginLabel: "Sign in with OIDC",
  });
  const [oidcClientSecret, setOidcClientSecret] = useState("");
  const [oidcStatus, setOidcStatus] = useState({ type: "", message: "" });
  const [oidcLoading, setOidcLoading] = useState(false);
  const [oidcTestLoading, setOidcTestLoading] = useState(false);
  const [oidcTestStatus, setOidcTestStatus] = useState({ type: "", message: "" });
  const [oidcExpanded, setOidcExpanded] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const oidcRedirectUri = origin ? `${origin}/api/auth/oidc/callback` : "/api/auth/oidc/callback";
  const discordRedirectUri = origin ? `${origin}/api/auth/discord/callback` : "/api/auth/discord/callback";

  const [ssoTypeTab, setSsoTypeTab] = useState("saml");
  const [samlForm, setSamlForm] = useState({
    samlEntryPoint: "",
    samlIssuer: DEFAULT_SAML_ISSUER,
    samlCert: "",
    samlLoginLabel: "Sign in with SAML SSO",
    samlAttributeEmail: "email",
    samlAttributeName: "name",
  });
  const [samlStatus, setSamlStatus] = useState({ type: "", message: "" });
  const [samlLoading, setSamlLoading] = useState(false);
  const [samlTestLoading, setSamlTestLoading] = useState(false);
  const [samlTestStatus, setSamlTestStatus] = useState({ type: "", message: "" });
  const [showSamlGuide, setShowSamlGuide] = useState(false);
  const idpMetadataFileRef = useRef(null);
  const certFileRef = useRef(null);

  const importFileRef = useRef(null);
  const [proxyForm, setProxyForm] = useState(DEFAULT_PROXY);
  const [proxyStatus, setProxyStatus] = useState({ type: "", message: "" });
  const [proxyLoading, setProxyLoading] = useState(false);
  const [proxyTestLoading, setProxyTestLoading] = useState(false);
  const [discordForm, setDiscordForm] = useState({
    enabled: false,
    webhooks: [],
    roleIds: "",
    content: DEFAULT_CLAUDE_DISCORD_CONTENT,
  });
  const [discordStatus, setDiscordStatus] = useState({ type: "", message: "" });
  const [discordLoading, setDiscordLoading] = useState(false);
  const [discordRoleDraft, setDiscordRoleDraft] = useState("");
  const [codexForm, setCodexForm] = useState({
    enabled: false,
    webhooks: [],
    roleIds: "",
    content: DEFAULT_CODEX_DISCORD_CONTENT,
  });
  const [codexStatus, setCodexStatus] = useState({ type: "", message: "" });
  const [codexLoading, setCodexLoading] = useState(false);
  const [codexRoleDraft, setCodexRoleDraft] = useState("");
  const [discordLogin, setDiscordLogin] = useState({
    available: false,
    linked: false,
    discordId: null,
    status: { type: "", message: "" },
    loading: false,
    loadingStatus: true,
  });
  const [discordConfig, setDiscordConfig] = useState({
    enabled: false,
    clientId: "",
    clientSecret: "",
    adminIds: [],
    configured: false,
    env: { clientId: false, clientSecret: false, adminIds: false },
  });
  const [discordConfigStatus, setDiscordConfigStatus] = useState({ type: "", message: "" });
  const [discordConfigLoading, setDiscordConfigLoading] = useState(false);
  const [discordConfigTestStatus, setDiscordConfigTestStatus] = useState({ type: "", message: "" });
  const [discordConfigTestLoading, setDiscordConfigTestLoading] = useState(false);
  const [adminIdDraft, setAdminIdDraft] = useState("");
  const [routingBusy, setRoutingBusy] = useState({ fallback: false, combo: false, sticky: false, comboSticky: false });
  const [observabilityBusy, setObservabilityBusy] = useState(false);

  useHashTarget(!loading && !loadError);

  useEffect(() => {
    if (loading || loadError) return undefined;
    const timer = window.setTimeout(() => SETTINGS_SECTIONS.forEach((item) => preloadSection(item.id)), PRELOAD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [loading, loadError]);

  const reload = () => {
    setLoadError("");
    setLoading(true);
    setReloadKey((key) => key + 1);
  };

  const loadDiscordLogin = async () => {
    try {
      const res = await fetch("/api/auth/discord/status", { cache: "no-store" });
      const data = await readJson(res);
      setDiscordLogin((prev) => ({
        ...prev,
        available: data?.data?.available === true,
        linked: !!data?.data?.discordId,
        discordId: data?.data?.discordId || null,
        loadingStatus: false,
      }));
    } catch {
      setDiscordLogin((prev) => ({ ...prev, available: false, loadingStatus: false }));
    }
  };

  useEffect(() => {
    loadDiscordLogin();
    const result = new URLSearchParams(window.location.search).get("discord");
    if (result === "linked") setDiscordLogin((prev) => ({ ...prev, status: { type: "success", message: "Discord account linked" } }));
    if (result === "conflict") setDiscordLogin((prev) => ({ ...prev, status: { type: "error", message: "This Discord account is already linked to another user" } }));
  }, []);

  useEffect(() => {
    const { section: requested, discord } = sectionFromLocation();
    const next = resolveSection(discord ? "security" : requested);
    setSection(next);
    preloadSection(next);
  }, [queryString]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/settings")
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load settings");
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        if (!data || typeof data !== "object") throw new Error("Failed to load settings");
        setSettings(data);
        const forms = applySettingsToForms(data);
        setOidcForm(forms.oidcForm);
        setOidcClientSecret("");
        setDiscordConfig(discordConfigFromSettings(data));
        setSsoTypeTab(forms.ssoTypeTab);
        setSamlForm(forms.samlForm);
        if (forms.expandSso) setOidcExpanded(true);
        setProxyForm(forms.proxyForm);
        setDiscordForm(forms.discordForm);
        setCodexForm(forms.codexForm);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError("Settings could not be loaded.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const openSection = (id) => {
    if (id === section) return;
    setSection(id);
    preloadSection(id);
    window.history.replaceState(null, "", `/dashboard/profile?section=${id}`);
  };

  const saveDiscordConfig = async (patch = {}) => {
    const previous = discordConfig.enabled;
    setDiscordConfigLoading(true);
    setDiscordConfigStatus({ type: "", message: "" });
    setDiscordConfigTestStatus({ type: "", message: "" });
    try {
      const payload = {
        discordEnabled: discordConfig.enabled,
        discordClientId: discordConfig.clientId.trim(),
        discordAdminIds: discordConfig.adminIds,
        ...patch,
      };
      const secret = (patch.discordClientSecret ?? discordConfig.clientSecret).trim();
      if (secret) payload.discordClientSecret = secret;
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJson(res);
      if (!res.ok) {
        const message = data?.error || "Failed to save Discord settings";
        if (typeof patch.discordEnabled === "boolean") setDiscordConfig((prev) => ({ ...prev, enabled: previous }));
        setDiscordConfigStatus({ type: "error", message });
        notify.error(message);
        return;
      }
      setSettings((prev) => ({ ...prev, ...data }));
      setDiscordConfig(discordConfigFromSettings(data));
      setDiscordConfigStatus({ type: "success", message: "Discord settings saved" });
      notify.success("Discord settings saved");
      loadDiscordLogin();
    } catch {
      if (typeof patch.discordEnabled === "boolean") setDiscordConfig((prev) => ({ ...prev, enabled: previous }));
      setDiscordConfigStatus({ type: "error", message: "Failed to save Discord settings" });
      notify.error("Failed to save Discord settings");
    } finally {
      setDiscordConfigLoading(false);
    }
  };

  const addAdminId = () => {
    const id = adminIdDraft.trim();
    if (!ID_PATTERN.test(id)) {
      setDiscordConfigStatus({ type: "error", message: "Discord IDs are 17-20 digits." });
      return;
    }
    if (discordConfig.adminIds.includes(id)) {
      setAdminIdDraft("");
      return;
    }
    setDiscordConfig((prev) => ({ ...prev, adminIds: [...prev.adminIds, id] }));
    setAdminIdDraft("");
    setDiscordConfigStatus({ type: "", message: "" });
  };

  const removeAdminId = (id) => {
    setDiscordConfig((prev) => ({ ...prev, adminIds: prev.adminIds.filter((entry) => entry !== id) }));
  };

  const testDiscordConfig = async () => {
    setDiscordConfigTestLoading(true);
    setDiscordConfigTestStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/auth/discord/test", { method: "POST" });
      const data = await readJson(res);
      setDiscordConfigTestStatus({ type: res.ok && data?.success ? "success" : "error", message: data?.message || "Discord test failed" });
    } catch {
      setDiscordConfigTestStatus({ type: "error", message: "Discord test failed" });
    } finally {
      setDiscordConfigTestLoading(false);
    }
  };

  const unlinkDiscord = async () => {
    setDiscordLogin((prev) => ({ ...prev, loading: true, status: { type: "", message: "" } }));
    try {
      const res = await fetch("/api/auth/discord/unlink", { method: "POST" });
      const data = await readJson(res);
      if (res.ok && data?.success) {
        setDiscordLogin((prev) => ({ ...prev, linked: false, discordId: null, status: { type: "success", message: data.message || "Discord account unlinked" } }));
      } else {
        setDiscordLogin((prev) => ({ ...prev, status: { type: "error", message: data?.message || "Failed to unlink Discord account" } }));
      }
    } catch {
      setDiscordLogin((prev) => ({ ...prev, status: { type: "error", message: "Failed to unlink Discord account" } }));
    } finally {
      setDiscordLogin((prev) => ({ ...prev, loading: false }));
    }
  };

  const updateOutboundProxy = async (e) => {
    e.preventDefault();
    if (settings.outboundProxyEnabled !== true) return;
    setProxyLoading(true);
    setProxyStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outboundProxyUrl: proxyForm.outboundProxyUrl,
          outboundNoProxy: proxyForm.outboundNoProxy,
        }),
      });
      const data = await readJson(res);
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setProxyStatus({ type: "success", message: "Proxy settings applied" });
      } else {
        setProxyStatus({ type: "error", message: data.error || "Failed to update proxy settings" });
      }
    } catch {
      setProxyStatus({ type: "error", message: "An error occurred" });
    } finally {
      setProxyLoading(false);
    }
  };

  const testOutboundProxy = async () => {
    if (settings.outboundProxyEnabled !== true) return;
    const proxyUrl = (proxyForm.outboundProxyUrl || "").trim();
    if (!proxyUrl) {
      setProxyStatus({ type: "error", message: "Please enter a Proxy URL to test" });
      return;
    }
    setProxyTestLoading(true);
    setProxyStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings/proxy-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proxyUrl }),
      });
      const data = await readJson(res);
      if (res.ok && data?.ok) {
        setProxyStatus({ type: "success", message: `Proxy test OK (${data.status}) in ${data.elapsedMs}ms` });
      } else {
        setProxyStatus({ type: "error", message: data?.error || "Proxy test failed" });
      }
    } catch {
      setProxyStatus({ type: "error", message: "An error occurred" });
    } finally {
      setProxyTestLoading(false);
    }
  };

  const updateOutboundProxyEnabled = async (outboundProxyEnabled) => {
    const previous = settings.outboundProxyEnabled === true;
    setSettings((prev) => ({ ...prev, outboundProxyEnabled }));
    setProxyLoading(true);
    setProxyStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outboundProxyEnabled }),
      });
      const data = await readJson(res);
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setProxyForm((prev) => ({ ...prev, outboundProxyEnabled: data?.outboundProxyEnabled === true }));
        setProxyStatus({ type: "success", message: outboundProxyEnabled ? "Proxy enabled" : "Proxy disabled" });
        notify.success(outboundProxyEnabled ? "Proxy enabled" : "Proxy disabled");
      } else {
        const message = data.error || "Failed to update proxy settings";
        setSettings((prev) => ({ ...prev, outboundProxyEnabled: previous }));
        setProxyStatus({ type: "error", message });
        notify.error(message);
      }
    } catch {
      setSettings((prev) => ({ ...prev, outboundProxyEnabled: previous }));
      setProxyStatus({ type: "error", message: "An error occurred" });
      notify.error("Failed to update proxy settings");
    } finally {
      setProxyLoading(false);
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (passwords.new.length < 8) {
      setPassStatus({ type: "error", message: "Password must be at least 8 characters" });
      notify.error("Password must be at least 8 characters");
      return;
    }
    if (passwords.new !== passwords.confirm) {
      setPassStatus({ type: "error", message: "Passwords do not match" });
      notify.error("Passwords do not match");
      return;
    }
    setPassLoading(true);
    setPassStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: passwords.current,
          newPassword: passwords.new,
        }),
      });
      const data = await readJson(res);
      if (res.ok) {
        setPassStatus({ type: "success", message: "Password updated" });
        notify.success("Password updated");
        setPasswords({ current: "", new: "", confirm: "" });
      } else {
        const message = data.error || "Failed to update password";
        setPassStatus({ type: "error", message });
        notify.error(message);
      }
    } catch {
      setPassStatus({ type: "error", message: "An error occurred" });
      notify.error("Failed to update password");
    } finally {
      setPassLoading(false);
    }
  };

  const updateFallbackStrategy = async (strategy) => {
    const previous = settings.fallbackStrategy;
    setRoutingBusy((prev) => ({ ...prev, fallback: true }));
    setSettings((prev) => ({ ...prev, fallbackStrategy: strategy }));
    const data = await patchSettings({ fallbackStrategy: strategy });
    setRoutingBusy((prev) => ({ ...prev, fallback: false }));
    if (!data) {
      setSettings((prev) => ({ ...prev, fallbackStrategy: previous }));
      notify.error("Failed to save routing settings");
      return false;
    }
    setSettings((prev) => ({ ...prev, ...data }));
    notify.success("Routing settings saved");
    return true;
  };

  const updateComboStrategy = async (strategy) => {
    const previous = settings.comboStrategy;
    setRoutingBusy((prev) => ({ ...prev, combo: true }));
    setSettings((prev) => ({ ...prev, comboStrategy: strategy }));
    const data = await patchSettings({ comboStrategy: strategy });
    setRoutingBusy((prev) => ({ ...prev, combo: false }));
    if (!data) {
      setSettings((prev) => ({ ...prev, comboStrategy: previous }));
      notify.error("Failed to save routing settings");
      return false;
    }
    setSettings((prev) => ({ ...prev, ...data }));
    notify.success("Routing settings saved");
    return true;
  };

  const updateStickyLimit = async (numLimit) => {
    const previous = settings.stickyRoundRobinLimit;
    setRoutingBusy((prev) => ({ ...prev, sticky: true }));
    setSettings((prev) => ({ ...prev, stickyRoundRobinLimit: numLimit }));
    const data = await patchSettings({ stickyRoundRobinLimit: numLimit });
    setRoutingBusy((prev) => ({ ...prev, sticky: false }));
    if (!data) {
      setSettings((prev) => ({ ...prev, stickyRoundRobinLimit: previous }));
      notify.error("Failed to save Sticky Limit");
      return false;
    }
    setSettings((prev) => ({ ...prev, ...data }));
    notify.success("Sticky Limit saved");
    return true;
  };

  const updateComboStickyLimit = async (numLimit) => {
    const previous = settings.comboStickyRoundRobinLimit;
    setRoutingBusy((prev) => ({ ...prev, comboSticky: true }));
    setSettings((prev) => ({ ...prev, comboStickyRoundRobinLimit: numLimit }));
    const data = await patchSettings({ comboStickyRoundRobinLimit: numLimit });
    setRoutingBusy((prev) => ({ ...prev, comboSticky: false }));
    if (!data) {
      setSettings((prev) => ({ ...prev, comboStickyRoundRobinLimit: previous }));
      notify.error("Failed to save Combo Sticky Limit");
      return false;
    }
    setSettings((prev) => ({ ...prev, ...data }));
    notify.success("Combo Sticky Limit saved");
    return true;
  };

  const updateOidcForm = (field, value) => {
    setOidcForm((prev) => ({ ...prev, [field]: value }));
  };

  const saveOidcSettings = async (authMode = oidcForm.authMode || "password") => {
    const issuerUrl = oidcForm.oidcIssuerUrl.trim();
    const clientId = oidcForm.oidcClientId.trim();
    const scopes = oidcForm.oidcScopes.trim();
    const loginLabel = oidcForm.oidcLoginLabel.trim();
    const secret = oidcClientSecret.trim();

    if (authMode !== "password" && (!issuerUrl || !clientId || !secret) && !settings.oidcConfigured) {
      setOidcStatus({ type: "error", message: "Issuer URL, client ID, and client secret are required to enable OIDC." });
      return;
    }

    setOidcLoading(true);
    setOidcStatus({ type: "", message: "" });
    setOidcTestStatus({ type: "", message: "" });

    try {
      const payload = {
        authMode,
        ssoType: "oidc",
        oidcIssuerUrl: issuerUrl,
        oidcClientId: clientId,
        oidcScopes: scopes || "openid profile email",
        oidcLoginLabel: loginLabel || "Sign in with OIDC",
      };
      if (secret) payload.oidcClientSecret = secret;

      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJson(res);
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setOidcForm({
          authMode: data?.authMode || authMode,
          oidcIssuerUrl: data?.oidcIssuerUrl || issuerUrl,
          oidcClientId: data?.oidcClientId || clientId,
          oidcScopes: data?.oidcScopes || scopes || "openid profile email",
          oidcLoginLabel: data?.oidcLoginLabel || loginLabel || "Sign in with OIDC",
        });
        setOidcClientSecret("");
        setOidcStatus({ type: "success", message: "OIDC settings saved" });
        notify.success("OIDC settings saved");
      } else {
        const message = data.error || "Failed to save OIDC settings";
        setOidcStatus({ type: "error", message });
        notify.error(message);
      }
    } catch {
      setOidcStatus({ type: "error", message: "An error occurred" });
      notify.error("Failed to save OIDC settings");
    } finally {
      setOidcLoading(false);
    }
  };

  const testOidcConnection = async () => {
    const issuerUrl = oidcForm.oidcIssuerUrl.trim();
    const clientId = oidcForm.oidcClientId.trim();
    const scopes = oidcForm.oidcScopes.trim();
    const secret = oidcClientSecret.trim();

    if (!issuerUrl || !clientId) {
      setOidcTestStatus({ type: "error", message: "Issuer URL and client ID are required to test the connection." });
      return;
    }

    setOidcTestLoading(true);
    setOidcStatus({ type: "", message: "" });
    setOidcTestStatus({ type: "", message: "" });

    try {
      const res = await fetch("/api/auth/oidc/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issuerUrl,
          clientId,
          scopes: scopes || "openid profile email",
          ...(secret ? { clientSecret: secret } : {}),
        }),
      });
      const data = await readJson(res);
      if (res.ok && data?.ok) {
        const statusMessage = data.clientSecretTested
          ? data.clientSecretValid === true
            ? `Connection OK. Discovery loaded from ${data.issuerUrl}. Client secret validated too.`
            : `Connection OK. Discovery loaded from ${data.issuerUrl}. Client secret was not checked.`
          : `Connection OK. Discovery loaded from ${data.issuerUrl}.`;
        setOidcTestStatus({ type: "success", message: statusMessage });
      } else {
        setOidcTestStatus({ type: "error", message: data.error || "OIDC connection test failed" });
      }
    } catch {
      setOidcTestStatus({ type: "error", message: "An error occurred" });
    } finally {
      setOidcTestLoading(false);
    }
  };

  const updateSamlForm = (field, value) => {
    setSamlForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleIdpMetadataUpload = (event) => {
    const file = event.target.files?.[0];
    if (idpMetadataFileRef.current) idpMetadataFileRef.current.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const xmlText = e.target?.result || "";
        const parser = new DOMParser();
        const doc = parser.parseFromString(xmlText, "text/xml");
        if (doc.querySelector("parsererror")) {
          setSamlStatus({ type: "error", message: "Unable to parse valid SAML IdP metadata from XML file" });
          return;
        }
        const ssoNodes = Array.from(doc.querySelectorAll("SingleSignOnService, *|SingleSignOnService"));
        let ssoUrl = "";
        for (const node of ssoNodes) {
          const binding = node.getAttribute("Binding") || "";
          const location = node.getAttribute("Location") || "";
          if (location) {
            ssoUrl = location;
            if (binding.includes("HTTP-Redirect")) break;
          }
        }
        const certNodes = Array.from(doc.querySelectorAll("X509Certificate, *|X509Certificate"));
        const certStr = certNodes.length > 0 ? certNodes[0].textContent.trim() : "";

        setSamlForm((prev) => ({
          ...prev,
          samlEntryPoint: ssoUrl || prev.samlEntryPoint,
          samlIssuer: prev.samlIssuer || DEFAULT_SAML_ISSUER,
          samlCert: certStr || prev.samlCert,
        }));

        setSamlStatus({
          type: "success",
          message: `IdP Metadata imported! (SSO URL: ${ssoUrl ? "found" : "not found"}, EntityID: ${doc.documentElement.getAttribute("entityID") ? "found" : "not found"}, Cert: ${certStr ? "found" : "not found"})`,
        });
      } catch {
        setSamlStatus({ type: "error", message: "Error reading IdP Metadata XML file" });
      }
    };
    reader.readAsText(file);
  };

  const handleCertFileUpload = (event) => {
    const file = event.target.files?.[0];
    if (certFileRef.current) certFileRef.current.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      setSamlForm((prev) => ({ ...prev, samlCert: (e.target?.result || "").trim() }));
      setSamlStatus({ type: "success", message: "Certificate file loaded into configuration." });
    };
    reader.readAsText(file);
  };

  const saveSamlSettings = async (targetAuthMode = oidcForm.authMode || "password") => {
    setSamlLoading(true);
    setSamlStatus({ type: "", message: "" });
    setSamlTestStatus({ type: "", message: "" });

    try {
      const payload = {
        authMode: targetAuthMode,
        ssoType: "saml",
        samlEntryPoint: samlForm.samlEntryPoint.trim(),
        samlIssuer: samlForm.samlIssuer.trim() || DEFAULT_SAML_ISSUER,
        samlCert: samlForm.samlCert.trim(),
        samlLoginLabel: samlForm.samlLoginLabel.trim() || "Sign in with SAML SSO",
        samlAttributeEmail: samlForm.samlAttributeEmail.trim() || "email",
        samlAttributeName: samlForm.samlAttributeName.trim() || "name",
      };
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJson(res);
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setSamlForm({
          samlEntryPoint: data?.samlEntryPoint || payload.samlEntryPoint,
          samlIssuer: data?.samlIssuer || payload.samlIssuer,
          samlCert: data?.samlCert || payload.samlCert,
          samlLoginLabel: data?.samlLoginLabel || payload.samlLoginLabel,
          samlAttributeEmail: data?.samlAttributeEmail || payload.samlAttributeEmail,
          samlAttributeName: data?.samlAttributeName || payload.samlAttributeName,
        });
        setSamlStatus({ type: "success", message: "SAML 2.0 settings saved" });
        notify.success("SAML 2.0 settings saved");
      } else {
        const message = data.error || "Failed to save SAML settings";
        setSamlStatus({ type: "error", message });
        notify.error(message);
      }
    } catch {
      setSamlStatus({ type: "error", message: "An error occurred while saving SAML settings" });
      notify.error("Failed to save SAML settings");
    } finally {
      setSamlLoading(false);
    }
  };

  const testSamlConnection = async () => {
    setSamlTestLoading(true);
    setSamlStatus({ type: "", message: "" });
    setSamlTestStatus({ type: "", message: "" });

    try {
      const res = await fetch("/api/auth/saml/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          samlEntryPoint: samlForm.samlEntryPoint.trim(),
          samlIssuer: samlForm.samlIssuer.trim(),
          samlCert: samlForm.samlCert.trim(),
        }),
      });
      const data = await readJson(res);
      if (res.ok && data.ok) {
        setSamlTestStatus({ type: "success", message: data.message || "SAML configuration verified!" });
      } else {
        setSamlTestStatus({ type: "error", message: data.error || "SAML configuration test failed" });
      }
    } catch {
      setSamlTestStatus({ type: "error", message: "An error occurred while testing SAML configuration" });
    } finally {
      setSamlTestLoading(false);
    }
  };

  const addDiscordRole = () => {
    const id = discordRoleDraft.trim();
    if (!ID_PATTERN.test(id)) {
      setDiscordStatus({ type: "error", message: "Discord role IDs are 17-20 digits." });
      return;
    }
    setDiscordForm((prev) => {
      const ids = parseRoleList(prev.roleIds);
      return ids.includes(id) ? prev : { ...prev, roleIds: [...ids, id].join(", ") };
    });
    setDiscordRoleDraft("");
    setDiscordStatus({ type: "", message: "" });
  };

  const removeDiscordRole = (id) => {
    setDiscordForm((prev) => ({
      ...prev,
      roleIds: parseRoleList(prev.roleIds).filter((entry) => entry !== id).join(", "),
    }));
  };

  const saveDiscordAlerts = async () => {
    const invalid = webhookListError(discordForm.webhooks);
    if (invalid) {
      setDiscordStatus({ type: "error", message: invalid });
      notify.error(invalid);
      return;
    }
    setDiscordLoading(true);
    setDiscordStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claudeDiscordAlerts: discordForm }),
      });
      const data = await readJson(res);
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setDiscordForm(toDiscordForm(data.claudeDiscordAlerts || discordForm, DEFAULT_CLAUDE_DISCORD_CONTENT));
        setDiscordStatus({ type: "success", message: "Discord alerts saved" });
        notify.success("Discord alerts saved");
      } else {
        const message = data.error || "Failed to save Discord alerts";
        setDiscordStatus({ type: "error", message });
        notify.error(message);
      }
    } catch {
      setDiscordStatus({ type: "error", message: "An error occurred" });
      notify.error("Failed to save Discord alerts");
    } finally {
      setDiscordLoading(false);
    }
  };

  const addCodexRole = () => {
    const id = codexRoleDraft.trim();
    if (!ID_PATTERN.test(id)) {
      setCodexStatus({ type: "error", message: "Discord role IDs are 17-20 digits." });
      return;
    }
    setCodexForm((prev) => {
      const ids = parseRoleList(prev.roleIds);
      return ids.includes(id) ? prev : { ...prev, roleIds: [...ids, id].join(", ") };
    });
    setCodexRoleDraft("");
    setCodexStatus({ type: "", message: "" });
  };

  const removeCodexRole = (id) => {
    setCodexForm((prev) => ({
      ...prev,
      roleIds: parseRoleList(prev.roleIds).filter((entry) => entry !== id).join(", "),
    }));
  };

  const saveCodexAlerts = async () => {
    const invalid = webhookListError(codexForm.webhooks);
    if (invalid) {
      setCodexStatus({ type: "error", message: invalid });
      notify.error(invalid);
      return;
    }
    setCodexLoading(true);
    setCodexStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codexDiscordAlerts: codexForm }),
      });
      const data = await readJson(res);
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setCodexForm(toDiscordForm(data.codexDiscordAlerts || codexForm, DEFAULT_CODEX_DISCORD_CONTENT));
        setCodexStatus({ type: "success", message: "Codex Discord alerts saved" });
        notify.success("Codex Discord alerts saved");
      } else {
        const message = data.error || "Failed to save Codex Discord alerts";
        setCodexStatus({ type: "error", message });
        notify.error(message);
      }
    } catch {
      setCodexStatus({ type: "error", message: "An error occurred" });
      notify.error("Failed to save Codex Discord alerts");
    } finally {
      setCodexLoading(false);
    }
  };

  const updateObservabilityEnabled = async (enabled) => {
    const previous = settings.enableObservability === true;
    setObservabilityBusy(true);
    setSettings((prev) => ({ ...prev, enableObservability: enabled }));
    const data = await patchSettings({ enableObservability: enabled });
    setObservabilityBusy(false);
    if (!data) {
      setSettings((prev) => ({ ...prev, enableObservability: previous }));
      notify.error("Failed to save Observability");
      return;
    }
    setSettings((prev) => ({ ...prev, ...data }));
    notify.success("Observability saved");
  };

  const reloadSettings = async () => {
    try {
      const res = await fetch("/api/settings");
      if (!res.ok) return;
      const data = await res.json();
      setSettings(data);
      setDiscordConfig(discordConfigFromSettings(data));
    } catch {
      return;
    }
  };

  const handleExportDatabase = async (password) => {
    setDbLoading(true);
    setDbStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings/database", {
        headers: { "x-9r-password": password },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to export database");
      }
      const payload = await res.json();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const stamp = new Date().toISOString().replace(/[.:]/g, "-");
      anchor.href = url;
      anchor.download = `420router-backup-${stamp}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setDbStatus({ type: "success", message: "Database backup downloaded" });
      notify.success("Database backup downloaded");
    } catch (err) {
      const message = err.message || "Failed to export database";
      setDbStatus({ type: "error", message });
      notify.error(message);
    } finally {
      setDbLoading(false);
    }
  };

  const handleImportDatabase = (event) => {
    const file = event.target.files?.[0];
    if (importFileRef.current) importFileRef.current.value = "";
    if (!file) return;
    pendingImportRef.current = file;
    setDbStatus({ type: "", message: "" });
    setDbAuth({ open: true, mode: "import", password: "" });
  };

  const runImportDatabase = async (password) => {
    const file = pendingImportRef.current;
    if (!file) return;
    setDbLoading(true);
    try {
      const raw = await file.text();
      const payload = JSON.parse(raw);
      const res = await fetch("/api/settings/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, password }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to import database");
      await reloadSettings();
      setDbStatus({ type: "success", message: "Database imported successfully" });
      notify.success("Database imported successfully");
    } catch (err) {
      const message = err.message || "Invalid backup file";
      setDbStatus({ type: "error", message });
      notify.error(message);
    } finally {
      pendingImportRef.current = null;
      setDbLoading(false);
    }
  };

  const handleDbAuthConfirm = async () => {
    const { mode, password } = dbAuth;
    setDbAuth({ open: false, mode: "", password: "" });
    if (mode === "export") await handleExportDatabase(password);
    else if (mode === "import") await runImportDatabase(password);
  };

  const version = settings.appVersion || APP_CONFIG.version;

  const renderSection = () => {
    switch (section) {
      case "general":
        return <GeneralSection theme={theme} setTheme={setTheme} />;
      case "security":
        return (
          <SecuritySection
            settings={settings}
            loading={loading}
            passwords={passwords}
            setPasswords={setPasswords}
            passStatus={passStatus}
            passLoading={passLoading}
            handlePasswordChange={handlePasswordChange}
            discordConfig={discordConfig}
            setDiscordConfig={setDiscordConfig}
            discordConfigLoading={discordConfigLoading}
            discordConfigStatus={discordConfigStatus}
            discordConfigTestStatus={discordConfigTestStatus}
            discordConfigTestLoading={discordConfigTestLoading}
            saveDiscordConfig={saveDiscordConfig}
            testDiscordConfig={testDiscordConfig}
            adminIdDraft={adminIdDraft}
            setAdminIdDraft={setAdminIdDraft}
            addAdminId={addAdminId}
            removeAdminId={removeAdminId}
            discordRedirectUri={discordRedirectUri}
            discordLogin={discordLogin}
            unlinkDiscord={unlinkDiscord}
            expanded={oidcExpanded}
            setExpanded={setOidcExpanded}
            ssoTypeTab={ssoTypeTab}
            setSsoTypeTab={setSsoTypeTab}
            oidcForm={oidcForm}
            updateOidcForm={updateOidcForm}
            oidcClientSecret={oidcClientSecret}
            setOidcClientSecret={setOidcClientSecret}
            oidcStatus={oidcStatus}
            oidcLoading={oidcLoading}
            oidcTestLoading={oidcTestLoading}
            oidcTestStatus={oidcTestStatus}
            saveOidcSettings={saveOidcSettings}
            testOidcConnection={testOidcConnection}
            oidcRedirectUri={oidcRedirectUri}
            samlForm={samlForm}
            updateSamlForm={updateSamlForm}
            handleIdpMetadataUpload={handleIdpMetadataUpload}
            handleCertFileUpload={handleCertFileUpload}
            saveSamlSettings={saveSamlSettings}
            testSamlConnection={testSamlConnection}
            samlStatus={samlStatus}
            samlLoading={samlLoading}
            samlTestLoading={samlTestLoading}
            samlTestStatus={samlTestStatus}
            showSamlGuide={showSamlGuide}
            setShowSamlGuide={setShowSamlGuide}
            idpMetadataFileRef={idpMetadataFileRef}
            certFileRef={certFileRef}
            origin={origin}
          />
        );
      case "routing":
        return (
          <RoutingSection
            settings={settings}
            loading={loading}
            routingBusy={routingBusy}
            updateFallbackStrategy={updateFallbackStrategy}
            updateComboStrategy={updateComboStrategy}
            updateStickyLimit={updateStickyLimit}
            updateComboStickyLimit={updateComboStickyLimit}
          />
        );
      case "network":
        return (
          <NetworkSection
            settings={settings}
            loading={loading}
            proxyForm={proxyForm}
            setProxyForm={setProxyForm}
            proxyStatus={proxyStatus}
            proxyLoading={proxyLoading}
            proxyTestLoading={proxyTestLoading}
            updateOutboundProxy={updateOutboundProxy}
            testOutboundProxy={testOutboundProxy}
            updateOutboundProxyEnabled={updateOutboundProxyEnabled}
          />
        );
      case "notifications":
        return (
          <NotificationsSection
            loading={loading}
            discordForm={discordForm}
            setDiscordForm={setDiscordForm}
            discordStatus={discordStatus}
            discordLoading={discordLoading}
            discordRoleDraft={discordRoleDraft}
            setDiscordRoleDraft={setDiscordRoleDraft}
            addDiscordRole={addDiscordRole}
            removeDiscordRole={removeDiscordRole}
            saveDiscordAlerts={saveDiscordAlerts}
            codexForm={codexForm}
            setCodexForm={setCodexForm}
            codexStatus={codexStatus}
            codexLoading={codexLoading}
            codexRoleDraft={codexRoleDraft}
            setCodexRoleDraft={setCodexRoleDraft}
            addCodexRole={addCodexRole}
            removeCodexRole={removeCodexRole}
            saveCodexAlerts={saveCodexAlerts}
          />
        );
      case "data":
        return (
          <DataSection
            loading={loading}
            observabilityEnabled={settings.enableObservability === true}
            observabilityBusy={observabilityBusy}
            updateObservabilityEnabled={updateObservabilityEnabled}
            dbLoading={dbLoading}
            dbStatus={dbStatus}
            importFileRef={importFileRef}
            onDownloadBackup={() => setDbAuth({ open: true, mode: "export", password: "" })}
            onImportBackup={handleImportDatabase}
          />
        );
      case "about":
        return <AboutSection version={version} />;
      default:
        return null;
    }
  };

  return (
    <>
      <SettingsFrame value={section} onChange={openSection} onPreload={preloadSection}>
        {loading ? (
          <SectionSkeleton />
        ) : loadError ? (
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 self-start border border-w-10 bg-surface p-4" role="alert">
            <span className="material-symbols-outlined text-[20px] text-danger" aria-hidden="true">error</span>
            <p className="text-[13px] font-medium text-foreground">Settings could not be loaded</p>
            <p className="text-[12px] text-w-70">Check your connection and try again.</p>
            <Button type="button" variant="secondary" icon="refresh" onClick={reload}>
              Try again
            </Button>
          </div>
        ) : (
          <Suspense fallback={<SectionSkeleton />}>
            <div className="grid min-w-0 flex-1 grid-cols-1 items-start gap-4">{renderSection()}</div>
          </Suspense>
        )}
      </SettingsFrame>

      <Modal
        isOpen={dbAuth.open}
        onClose={() => setDbAuth({ open: false, mode: "", password: "" })}
        title="Confirm Password"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDbAuth({ open: false, mode: "", password: "" })} disabled={dbLoading}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleDbAuthConfirm} loading={dbLoading} disabled={!dbAuth.password}>
              Confirm
            </Button>
          </>
        }
      >
        <p className="mb-3 text-[13px] text-w-70">
          Enter your current password to {dbAuth.mode === "export" ? "export" : "import"} the database.
        </p>
        <Input
          type="password"
          label="Current password"
          value={dbAuth.password}
          onChange={(e) => setDbAuth((s) => ({ ...s, password: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && dbAuth.password) handleDbAuthConfirm();
          }}
          autoFocus
        />
      </Modal>
    </>
  );
}
