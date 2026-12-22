"use client";

import { Suspense, useState, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, Button, Toggle, Input, PageHeader } from "@/shared/components/ui";
import Modal, { ConfirmModal } from "@/shared/components/Modal";
import { invalidateClientFetch } from "@/shared/services/clientFetchCache";
import { useTheme } from "@/shared/hooks/useTheme";
import { cn } from "@/shared/utils/cn";
import { APP_CONFIG } from "@/shared/constants/config";
import { DEFAULT_CLAUDE_DISCORD_CONTENT } from "@/shared/services/claudeDiscordAlertModel";
import { DEFAULT_CODEX_DISCORD_CONTENT } from "@/shared/services/resetAlertModel";
import { DiscordIdChips, RoleIdEditor, SettingsSkeleton } from "./settingsSections";
import SettingsNav, { SETTINGS_SECTIONS } from "./SettingsNav";

const DISCORD_ID_PATTERN = /^\d{17,20}$/;

const parseRoleList = (value) => String(value || "").split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean);

export default function ProfilePage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsPage />
    </Suspense>
  );
}

function SettingsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requested = searchParams.get("section") || (searchParams.has("discord") ? "security" : "");
  const section = SETTINGS_SECTIONS.some((item) => item.id === requested) ? requested : SETTINGS_SECTIONS[0].id;
  const openSection = (id) => router.replace(`/dashboard/profile?section=${id}`, { scroll: false });
  const { theme, setTheme, isDark } = useTheme();
  const [shutdownOpen, setShutdownOpen] = useState(false);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const [settings, setSettings] = useState({ fallbackStrategy: "fill-first" });
  const [loading, setLoading] = useState(true);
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
  const samlAcsUrl = origin ? `${origin}/api/auth/saml/acs` : "/api/auth/saml/acs";
  const samlMetadataUrl = origin ? `${origin}/api/auth/saml/metadata` : "/api/auth/saml/metadata";
  
  const [ssoTypeTab, setSsoTypeTab] = useState("saml");
  const [samlForm, setSamlForm] = useState({
    samlEntryPoint: "",
    samlIssuer: "urn:9router:sp",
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
  const [proxyForm, setProxyForm] = useState({
    outboundProxyEnabled: false,
    outboundProxyUrl: "",
    outboundNoProxy: "",
  });
  const [proxyStatus, setProxyStatus] = useState({ type: "", message: "" });
  const [proxyLoading, setProxyLoading] = useState(false);
  const [proxyTestLoading, setProxyTestLoading] = useState(false);
  const [discordForm, setDiscordForm] = useState({
    enabled: false,
    webhookUrl: "",
    roleIds: "",
    content: DEFAULT_CLAUDE_DISCORD_CONTENT,
  });
  const [discordStatus, setDiscordStatus] = useState({ type: "", message: "" });
  const [discordLoading, setDiscordLoading] = useState(false);
  const [discordTestLoading, setDiscordTestLoading] = useState(false);
  const [discordRoleDraft, setDiscordRoleDraft] = useState("");
  const [codexForm, setCodexForm] = useState({
    enabled: false,
    webhookUrl: "",
    roleIds: "",
    content: DEFAULT_CODEX_DISCORD_CONTENT,
  });
  const [codexStatus, setCodexStatus] = useState({ type: "", message: "" });
  const [codexLoading, setCodexLoading] = useState(false);
  const [codexTestLoading, setCodexTestLoading] = useState(false);
  const [codexRoleDraft, setCodexRoleDraft] = useState("");
  const [discordLogin, setDiscordLogin] = useState({
    available: false,
    linked: false,
    discordId: null,
    status: { type: "", message: "" },
    loading: false,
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
  const [discordConfigTestStatus, setDiscordTestStatus] = useState({ type: "", message: "" });
  const [discordConfigTestLoading, setDiscordConfigTestLoading] = useState(false);
  const [adminIdDraft, setAdminIdDraft] = useState("");

  const [isRemoteHost, setIsRemoteHost] = useState(false);
  useEffect(() => {
    if (typeof window !== "undefined")
      setIsRemoteHost(!["localhost", "127.0.0.1", "::1"].includes(window.location.hostname));
  }, []);

  const loadDiscordLogin = async () => {
    try {
      const res = await fetch("/api/auth/discord/status", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      setDiscordLogin((prev) => ({
        ...prev,
        available: data?.data?.available === true,
        linked: !!data?.data?.discordId,
        discordId: data?.data?.discordId || null,
      }));
    } catch {
      setDiscordLogin((prev) => ({ ...prev, available: false }));
    }
  };

  useEffect(() => {
    loadDiscordLogin();
    const params = new URLSearchParams(window.location.search);
    const result = params.get("discord");
    if (result === "linked") setDiscordLogin((prev) => ({ ...prev, status: { type: "success", message: "Discord account linked" } }));
    if (result === "conflict") setDiscordLogin((prev) => ({ ...prev, status: { type: "error", message: "This Discord account is already linked to another user" } }));
  }, []);

  const applyDiscordConfigFromSettings = (data) => {
    setDiscordConfig({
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
    });
  };

  const saveDiscordConfig = async (patch = {}) => {
    setDiscordConfigLoading(true);
    setDiscordConfigStatus({ type: "", message: "" });
    setDiscordTestStatus({ type: "", message: "" });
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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDiscordConfigStatus({ type: "error", message: data?.error || "Failed to save Discord settings" });
        return;
      }
      setSettings((prev) => ({ ...prev, ...data }));
      applyDiscordConfigFromSettings(data);
      setDiscordConfigStatus({ type: "success", message: "Discord settings saved" });
      loadDiscordLogin();
    } catch {
      setDiscordConfigStatus({ type: "error", message: "Failed to save Discord settings" });
    } finally {
      setDiscordConfigLoading(false);
    }
  };

  const addAdminId = () => {
    const id = adminIdDraft.trim();
    if (!DISCORD_ID_PATTERN.test(id)) {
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
    setDiscordTestStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/auth/discord/test", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      setDiscordTestStatus({ type: res.ok && data?.success ? "success" : "error", message: data?.message || "Discord test failed" });
    } catch {
      setDiscordTestStatus({ type: "error", message: "Discord test failed" });
    } finally {
      setDiscordConfigTestLoading(false);
    }
  };

  const unlinkDiscord = async () => {
    setDiscordLogin((prev) => ({ ...prev, loading: true, status: { type: "", message: "" } }));
    try {
      const res = await fetch("/api/auth/discord/unlink", { method: "POST" });
      const data = await res.json().catch(() => ({}));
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

  useEffect(() => {
    fetch("/api/settings")
      .then((res) => res.json())
      .then((data) => {
        setSettings(data);
        setOidcForm({
          authMode: data?.authMode || "password",
          oidcIssuerUrl: data?.oidcIssuerUrl || "",
          oidcClientId: data?.oidcClientId || "",
          oidcScopes: data?.oidcScopes || "openid profile email",
          oidcLoginLabel: data?.oidcLoginLabel || "Sign in with OIDC",
        });
        setOidcClientSecret("");
        applyDiscordConfigFromSettings(data);
        setSsoTypeTab(data?.ssoType || "saml");
        setSamlForm({
          samlEntryPoint: data?.samlEntryPoint || "",
          samlIssuer: data?.samlIssuer || "urn:9router:sp",
          samlCert: data?.samlCert || "",
          samlLoginLabel: data?.samlLoginLabel || "Sign in with SAML SSO",
          samlAttributeEmail: data?.samlAttributeEmail || "email",
          samlAttributeName: data?.samlAttributeName || "name",
        });
        if (
          data?.authMode === "sso" ||
          data?.authMode === "saml" ||
          data?.authMode === "oidc" ||
          data?.authMode === "both"
        ) {
          setOidcExpanded(true);
        }
        setProxyForm({
          outboundProxyEnabled: data?.outboundProxyEnabled === true,
          outboundProxyUrl: data?.outboundProxyUrl || "",
          outboundNoProxy: data?.outboundNoProxy || "",
        });
        const alerts = data?.claudeDiscordAlerts || {};
        setDiscordForm({
          enabled: alerts.enabled === true,
          webhookUrl: alerts.webhookUrl || "",
          roleIds: alerts.roleIds || "",
          content: alerts.content || DEFAULT_CLAUDE_DISCORD_CONTENT,
        });
        const codexAlerts = data?.codexDiscordAlerts || {};
        setCodexForm({
          enabled: codexAlerts.enabled === true,
          webhookUrl: codexAlerts.webhookUrl || "",
          roleIds: codexAlerts.roleIds || "",
          content: codexAlerts.content || DEFAULT_CODEX_DISCORD_CONTENT,
        });
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch settings:", err);
        setLoading(false);
      });
  }, []);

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

      const data = await res.json();
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setProxyStatus({ type: "success", message: "Proxy settings applied" });
      } else {
        setProxyStatus({ type: "error", message: data.error || "Failed to update proxy settings" });
      }
    } catch (err) {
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

      const data = await res.json();
      if (res.ok && data?.ok) {
        setProxyStatus({
          type: "success",
          message: `Proxy test OK (${data.status}) in ${data.elapsedMs}ms`,
        });
      } else {
        setProxyStatus({
          type: "error",
          message: data?.error || "Proxy test failed",
        });
      }
    } catch (err) {
      setProxyStatus({ type: "error", message: "An error occurred" });
    } finally {
      setProxyTestLoading(false);
    }
  };

  const updateOutboundProxyEnabled = async (outboundProxyEnabled) => {
    setProxyLoading(true);
    setProxyStatus({ type: "", message: "" });

    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outboundProxyEnabled }),
      });

      const data = await res.json();
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        setProxyForm((prev) => ({ ...prev, outboundProxyEnabled: data?.outboundProxyEnabled === true }));
        setProxyStatus({
          type: "success",
          message: outboundProxyEnabled ? "Proxy enabled" : "Proxy disabled",
        });
      } else {
        setProxyStatus({ type: "error", message: data.error || "Failed to update proxy settings" });
      }
    } catch (err) {
      setProxyStatus({ type: "error", message: "An error occurred" });
    } finally {
      setProxyLoading(false);
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (passwords.new !== passwords.confirm) {
      setPassStatus({ type: "error", message: "Passwords do not match" });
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

      const data = await res.json();

      if (res.ok) {
        setPassStatus({ type: "success", message: "Password updated successfully" });
        setPasswords({ current: "", new: "", confirm: "" });
      } else {
        setPassStatus({ type: "error", message: data.error || "Failed to update password" });
      }
    } catch (err) {
      setPassStatus({ type: "error", message: "An error occurred" });
    } finally {
      setPassLoading(false);
    }
  };

  const updateFallbackStrategy = async (strategy) => {
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fallbackStrategy: strategy }),
      });
      if (res.ok) {
        setSettings(prev => ({ ...prev, fallbackStrategy: strategy }));
      }
    } catch (err) {
      console.error("Failed to update settings:", err);
    }
  };

  const updateComboStrategy = async (strategy) => {
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comboStrategy: strategy }),
      });
      if (res.ok) {
        setSettings(prev => ({ ...prev, comboStrategy: strategy }));
      }
    } catch (err) {
      console.error("Failed to update combo strategy:", err);
    }
  };

  const updateStickyLimit = async (limit) => {
    const numLimit = parseInt(limit);
    if (isNaN(numLimit) || numLimit < 1) return;

    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stickyRoundRobinLimit: numLimit }),
      });
      if (res.ok) {
        setSettings(prev => ({ ...prev, stickyRoundRobinLimit: numLimit }));
      }
    } catch (err) {
      console.error("Failed to update sticky limit:", err);
    }
  };

  const updateComboStickyLimit = async (limit) => {
    const numLimit = parseInt(limit);
    if (isNaN(numLimit) || numLimit < 1) return;

    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comboStickyRoundRobinLimit: numLimit }),
      });
      if (res.ok) {
        setSettings(prev => ({ ...prev, comboStickyRoundRobinLimit: numLimit }));
      }
    } catch (err) {
      console.error("Failed to update combo sticky limit:", err);
    }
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
      if (secret) {
        payload.oidcClientSecret = secret;
      }

      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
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
        setOidcStatus({
          type: "success",
          message:
            authMode === "oidc"
              ? "OIDC login enabled"
              : authMode === "both"
                ? "Password and OIDC login enabled"
                : "OIDC settings saved",
        });
      } else {
        setOidcStatus({ type: "error", message: data.error || "Failed to save OIDC settings" });
      }
    } catch (err) {
      setOidcStatus({ type: "error", message: "An error occurred" });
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
      const saveRes = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authMode: oidcForm.authMode || settings.authMode || "password",
          oidcIssuerUrl: issuerUrl,
          oidcClientId: clientId,
          oidcScopes: scopes || "openid profile email",
          oidcLoginLabel: oidcForm.oidcLoginLabel.trim() || "Sign in with OIDC",
          ...(secret ? { oidcClientSecret: secret } : {}),
        }),
      });

      const saved = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok) {
        setOidcTestStatus({
          type: "error",
          message: saved.error || "Failed to save OIDC settings before testing",
        });
        return;
      }

      const res = await fetch("/api/auth/oidc/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issuerUrl: saved.oidcIssuerUrl || issuerUrl,
          clientId: saved.oidcClientId || clientId,
          scopes: saved.oidcScopes || scopes || "openid profile email",
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        const statusMessage = data.clientSecretTested
          ? data.clientSecretValid === true
            ? `Connection OK. Discovery loaded from ${data.issuerUrl}. Client secret validated too.`
            : `Connection OK. Discovery loaded from ${data.issuerUrl}. Client secret was not checked.`
          : `Connection OK. Discovery loaded from ${data.issuerUrl}.`;
        setOidcTestStatus({
          type: "success",
          message: statusMessage,
        });
      } else {
        setOidcTestStatus({ type: "error", message: data.error || "OIDC connection test failed" });
      }
    } catch (err) {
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
        const parserError = doc.querySelector("parsererror");
        if (parserError) {
          setSamlStatus({ type: "error", message: "Unable to parse valid SAML IdP metadata from XML file" });
          return;
        }

        const entityID = doc.documentElement.getAttribute("entityID") || "";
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
        let certStr = "";
        if (certNodes.length > 0) {
          certStr = certNodes[0].textContent.trim();
        }

        setSamlForm((prev) => ({
          ...prev,
          samlEntryPoint: ssoUrl || prev.samlEntryPoint,
          samlIssuer: prev.samlIssuer || "urn:9router:sp",
          samlCert: certStr || prev.samlCert,
        }));

        setSamlStatus({
          type: "success",
          message: `IdP Metadata imported! (SSO URL: ${ssoUrl ? "found" : "not found"}, EntityID: ${entityID ? "found" : "not found"}, Cert: ${certStr ? "found" : "not found"})`,
        });
      } catch (err) {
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
      const text = e.target?.result || "";
      setSamlForm((prev) => ({ ...prev, samlCert: text.trim() }));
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
        samlIssuer: samlForm.samlIssuer.trim() || "urn:9router:sp",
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

      const data = await res.json();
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
        setSamlStatus({
          type: "success",
          message:
            targetAuthMode === "sso" || targetAuthMode === "saml"
              ? "SAML SSO login enabled"
              : targetAuthMode === "both"
                ? "Password and SAML SSO login enabled"
                : "SAML 2.0 settings saved",
        });
      } else {
        setSamlStatus({ type: "error", message: data.error || "Failed to save SAML settings" });
      }
    } catch {
      setSamlStatus({ type: "error", message: "An error occurred while saving SAML settings" });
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

      const data = await res.json();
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
    if (!DISCORD_ID_PATTERN.test(id)) {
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
    setDiscordLoading(true);
    setDiscordStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claudeDiscordAlerts: discordForm }),
      });
      const data = await res.json();
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        const alerts = data.claudeDiscordAlerts || discordForm;
        setDiscordForm({
          enabled: alerts.enabled === true,
          webhookUrl: alerts.webhookUrl || "",
          roleIds: alerts.roleIds || "",
          content: alerts.content || DEFAULT_CLAUDE_DISCORD_CONTENT,
        });
        setDiscordStatus({ type: "success", message: "Discord alerts saved" });
      } else {
        setDiscordStatus({ type: "error", message: data.error || "Failed to save Discord alerts" });
      }
    } catch {
      setDiscordStatus({ type: "error", message: "An error occurred" });
    } finally {
      setDiscordLoading(false);
    }
  };

  const testDiscordAlerts = async () => {
    setDiscordTestLoading(true);
    setDiscordStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings/claude-discord-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(discordForm),
      });
      const data = await res.json();
      if (res.ok) {
        setDiscordStatus({ type: "success", message: "Test message sent" });
      } else {
        setDiscordStatus({ type: "error", message: data.error || "Discord test failed" });
      }
    } catch {
      setDiscordStatus({ type: "error", message: "An error occurred" });
    } finally {
      setDiscordTestLoading(false);
    }
  };

  const addCodexRole = () => {
    const id = codexRoleDraft.trim();
    if (!DISCORD_ID_PATTERN.test(id)) {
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
    setCodexLoading(true);
    setCodexStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codexDiscordAlerts: codexForm }),
      });
      const data = await res.json();
      if (res.ok) {
        setSettings((prev) => ({ ...prev, ...data }));
        const alerts = data.codexDiscordAlerts || codexForm;
        setCodexForm({
          enabled: alerts.enabled === true,
          webhookUrl: alerts.webhookUrl || "",
          roleIds: alerts.roleIds || "",
          content: alerts.content || DEFAULT_CODEX_DISCORD_CONTENT,
        });
        setCodexStatus({ type: "success", message: "Codex Discord alerts saved" });
      } else {
        setCodexStatus({ type: "error", message: data.error || "Failed to save Codex Discord alerts" });
      }
    } catch {
      setCodexStatus({ type: "error", message: "An error occurred" });
    } finally {
      setCodexLoading(false);
    }
  };

  const testCodexAlerts = async () => {
    setCodexTestLoading(true);
    setCodexStatus({ type: "", message: "" });
    try {
      const res = await fetch("/api/settings/codex-discord-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(codexForm),
      });
      const data = await res.json();
      if (res.ok) {
        setCodexStatus({ type: "success", message: "Test message sent" });
      } else {
        setCodexStatus({ type: "error", message: data.error || "Discord test failed" });
      }
    } catch {
      setCodexStatus({ type: "error", message: "An error occurred" });
    } finally {
      setCodexTestLoading(false);
    }
  };

  const updateObservabilityEnabled = async (enabled) => {
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enableObservability: enabled }),
      });
      if (res.ok) {
        setSettings(prev => ({ ...prev, enableObservability: enabled }));
      }
    } catch (err) {
      console.error("Failed to update enableObservability:", err);
    }
  };

  const reloadSettings = async () => {
    try {
      const res = await fetch("/api/settings");
      if (!res.ok) return;
      const data = await res.json();
      setSettings(data);
    } catch (err) {
      console.error("Failed to reload settings:", err);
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
      const content = JSON.stringify(payload, null, 2);
      const blob = new Blob([content], { type: "application/json" });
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
    } catch (err) {
      setDbStatus({ type: "error", message: err.message || "Failed to export database" });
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

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to import database");
      }

      await reloadSettings();
      setDbStatus({ type: "success", message: "Database imported successfully" });
    } catch (err) {
      setDbStatus({ type: "error", message: err.message || "Invalid backup file" });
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

  const observabilityEnabled = settings.enableObservability === true;

  const handleShutdown = async () => {
    setIsShuttingDown(true);
    try {
      await fetch("/api/version/shutdown", { method: "POST" });
    } catch (e) {
    }
    setIsShuttingDown(false);
    setShutdownOpen(false);
  };

  const handleLogout = async () => {
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (res.ok) {
        invalidateClientFetch();
        window.location.assign("/login");
      }
    } catch (err) {
      console.error("Failed to logout:", err);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title="Settings" description="Manage your preferences, security and integrations" />
      {loading ? <SettingsSkeleton /> : (
      <div className="flex min-w-0 flex-col gap-6 lg:flex-row lg:gap-10">
      <SettingsNav value={section} onChange={openSection} />
      <div className="grid min-w-0 flex-1 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {section === "general" && (<>
        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">palette</span>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-[13px] font-medium tracking-tight">Interface</h3>
              <p className="text-xs text-w-70">Theme</p>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-w-70">Theme</p>
              <div className="inline-flex p-1 bg-w-5">
                {["light", "dark", "system"].map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setTheme(option)}
                    className={cn(
                      "flex items-center justify-center gap-1.5 px-3 py-1.5 font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
                      theme === option
                        ? "bg-w-10 text-foreground"
                        : "text-w-70 hover:text-foreground"
                    )}
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {option === "light" ? "light_mode" : option === "dark" ? "dark_mode" : "contrast"}
                    </span>
                    <span className="capitalize text-xs">{option}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Card>
        </>)}

        {section === "security" && (<>
        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">shield</span>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-[13px] font-medium tracking-tight">Password</h3>
              <p className="text-xs text-w-70">{settings.hasPassword ? "Change the dashboard password" : "Set the dashboard password"}</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 p-3 mb-4 bg-bg border border-border">
            <p className="text-sm text-w-70">Dashboard login: always required</p>
            <span className="material-symbols-outlined text-[18px] text-w-70">lock</span>
          </div>
          <form onSubmit={handlePasswordChange} className="flex flex-col gap-4">
            {settings.hasPassword && (
              <Input
                label="Current password"
                type="password"
                placeholder="Enter current password"
                value={passwords.current}
                onChange={(e) => setPasswords({ ...passwords, current: e.target.value })}
                required
              />
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="New password"
                type="password"
                placeholder="Enter new password"
                value={passwords.new}
                onChange={(e) => setPasswords({ ...passwords, new: e.target.value })}
                required
              />
              <Input
                label="Confirm new password"
                type="password"
                placeholder="Confirm new password"
                value={passwords.confirm}
                onChange={(e) => setPasswords({ ...passwords, confirm: e.target.value })}
                required
              />
            </div>
            {passStatus.message && (
              <p className={`text-xs sm:text-sm ${passStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                {passStatus.message}
              </p>
            )}
            <div className="mt-auto pt-2">
              <Button type="submit" variant="primary" loading={passLoading} className="w-full sm:w-auto">
                {settings.hasPassword ? "Update Password" : "Set Password"}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">forum</span>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-[13px] font-medium tracking-tight">Discord</h3>
              <p className="text-xs text-w-70">
                {discordConfig.configured ? "Discord login configured" : "Discord login not configured"}
              </p>
            </div>
            <Toggle
              checked={discordConfig.enabled}
              onChange={(enabled) => { setDiscordConfig((prev) => ({ ...prev, enabled })); saveDiscordConfig({ discordEnabled: enabled }); }}
              disabled={discordConfigLoading}
            />
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Input
                label="Client ID"
                value={discordConfig.clientId}
                onChange={(e) => setDiscordConfig((prev) => ({ ...prev, clientId: e.target.value }))}
                placeholder="Discord application client ID"
                disabled={discordConfigLoading || discordConfig.env.clientId}
              />
              {discordConfig.env.clientId && <p className="text-[11px] text-w-70">set via environment</p>}
            </div>

            <div className="flex flex-col gap-1">
              <Input
                label="Client Secret"
                type="password"
                value={discordConfig.clientSecret}
                onChange={(e) => setDiscordConfig((prev) => ({ ...prev, clientSecret: e.target.value }))}
                placeholder={discordConfig.configured ? "Replace stored secret" : "Discord application client secret"}
                disabled={discordConfigLoading || discordConfig.env.clientSecret}
              />
              {discordConfig.env.clientSecret ? (
                <p className="text-[11px] text-w-70">set via environment</p>
              ) : discordConfig.configured ? (
                <p className="text-[11px] text-w-70">A secret is stored. Leave empty to keep it, type to replace it.</p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1">
              <p className="text-[12px] font-medium text-w-70">Admin Discord IDs</p>
              <div className="flex gap-2">
                <Input
                  value={adminIdDraft}
                  onChange={(e) => setAdminIdDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAdminId(); } }}
                  placeholder="17-20 digits"
                  disabled={discordConfigLoading || discordConfig.env.adminIds}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  icon="add"
                  onClick={addAdminId}
                  disabled={discordConfigLoading || discordConfig.env.adminIds || !adminIdDraft.trim()}
                >
                  Add
                </Button>
              </div>
              <DiscordIdChips ids={discordConfig.adminIds} onRemove={removeAdminId} />
              {discordConfig.env.adminIds && <p className="text-[11px] text-w-70">set via environment</p>}
            </div>

            <div className="flex flex-col gap-1">
              <p className="text-[12px] font-medium text-w-70">Redirect URI</p>
              <div className="flex items-center gap-2 p-2.5 bg-bg border border-border">
                <code className="flex-1 min-w-0 break-all font-mono text-[12px] text-foreground">{discordRedirectUri}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon="content_copy"
                  onClick={() => navigator.clipboard.writeText(discordRedirectUri)}
                >
                  Copy
                </Button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 mt-auto pt-1">
              <Button
                type="button"
                variant="primary"
                loading={discordConfigLoading}
                onClick={() => saveDiscordConfig()}
                className="w-full sm:w-auto"
              >
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                loading={discordConfigTestLoading}
                onClick={testDiscordConfig}
                className="w-full sm:w-auto"
              >
                Test configuration
              </Button>
            </div>
            {discordConfigStatus.message && (
              <p className={`text-xs sm:text-sm ${discordConfigStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                {discordConfigStatus.message}
              </p>
            )}
            {discordConfigTestStatus.message && (
              <p className={`text-xs sm:text-sm ${discordConfigTestStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                {discordConfigTestStatus.message}
              </p>
            )}

            <div className="flex flex-col gap-2 pt-4 border-t border-border/50">
              <p className="font-medium text-sm">Link your Discord</p>
              <p className="text-xs text-w-70">
                {discordLogin.available
                  ? discordLogin.linked
                    ? "Your Discord account is linked."
                    : "Link your Discord account to sign in with Discord."
                  : "Discord login is not configured."}
              </p>
              {discordLogin.available ? (
                discordLogin.linked ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-bg border border-border">
                    <p className="text-xs text-w-70 font-mono break-all">{discordLogin.discordId}</p>
                    <Button
                      type="button"
                      variant="outline"
                      loading={discordLogin.loading}
                      onClick={unlinkDiscord}
                      className="w-full sm:w-auto text-danger border-danger/30 hover:bg-danger-soft hover:border-danger/30"
                    >
                      Unlink
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    icon="link"
                    onClick={() => { window.location.href = "/api/auth/discord/link"; }}
                    className="w-full sm:w-auto"
                  >
                    Link Discord
                  </Button>
                )
              ) : null}
              {discordLogin.status.message && (
                <p className={`text-xs sm:text-sm ${discordLogin.status.type === "error" ? "text-danger" : "text-highlight"}`}>
                  {discordLogin.status.message}
                </p>
              )}
            </div>
          </div>
        </Card>

        <Card>
          <button
            type="button"
            onClick={() => setOidcExpanded((v) => !v)}
            className="w-full flex items-center gap-3 text-left"
          >
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">lock_open</span>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-[13px] font-medium tracking-tight">Single Sign-On (SSO)</h3>
              <p className="text-xs text-w-70">
                {settings.authMode === "sso" || settings.authMode === "oidc" || settings.authMode === "saml"
                  ? `${settings.ssoType === "saml" ? "SAML 2.0" : "OIDC"} SSO active`
                  : settings.authMode === "both"
                    ? `Password + ${settings.ssoType === "saml" ? "SAML 2.0" : "OIDC"} active`
                    : "Optional SSO via Okta, Entra ID, Keycloak, or OIDC"}
              </p>
            </div>
            <span className="material-symbols-outlined text-w-70 shrink-0">
              {oidcExpanded ? "expand_less" : "expand_more"}
            </span>
          </button>
          {oidcExpanded && (
            <div className="flex flex-col gap-4 mt-4">
              <p className="text-xs sm:text-sm text-w-70">
                Configure enterprise Single Sign-On (SSO) for dashboard access using SAML 2.0 or OIDC.
              </p>

              <div className="flex flex-col gap-2">
                <label className="font-medium text-sm sm:text-base">SSO Protocol</label>
                <div className="flex p-1 bg-w-5 border border-border">
                  <button
                    type="button"
                    onClick={() => setSsoTypeTab("saml")}
                    className={cn(
                      "flex-1 py-1.5 px-3 font-medium text-xs sm:text-sm transition-[background-color,border-color,color,opacity] duration-150 ease-terminal text-center",
                      ssoTypeTab === "saml"
                        ? "bg-w-10 text-foreground"
                        : "text-w-70 hover:text-foreground"
                    )}
                  >
                    SAML 2.0
                  </button>
                  <button
                    type="button"
                    onClick={() => setSsoTypeTab("oidc")}
                    className={cn(
                      "flex-1 py-1.5 px-3 font-medium text-xs sm:text-sm transition-[background-color,border-color,color,opacity] duration-150 ease-terminal text-center",
                      ssoTypeTab === "oidc"
                        ? "bg-w-10 text-foreground"
                        : "text-w-70 hover:text-foreground"
                    )}
                  >
                    OIDC
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <label className="font-medium text-sm sm:text-base">Auth Mode</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    {
                      value: "password",
                      title: "Password only",
                      desc: "Keep legacy password login.",
                    },
                    {
                      value: "sso",
                      title: `${ssoTypeTab === "saml" ? "SAML" : "OIDC"} only`,
                      desc: "Require SSO for dashboard access.",
                    },
                    {
                      value: "both",
                      title: "Both",
                      desc: "Allow password or SSO login.",
                    },
                  ].map((option) => {
                    const currentMode = oidcForm.authMode;
                    const active =
                      option.value === "password"
                        ? currentMode === "password"
                        : option.value === "sso"
                          ? currentMode === "sso" || currentMode === "saml" || currentMode === "oidc"
                          : currentMode === "both";
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => updateOidcForm("authMode", option.value)}
                        className={cn(
                          "text-left border p-3 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
                          active
                            ? "border-primary bg-primary/5"
                            : "border-border bg-bg hover:bg-w-5"
                        )}
                        disabled={loading || oidcLoading || samlLoading}
                      >
                        <p className="font-medium text-sm sm:text-base">{option.title}</p>
                        <p className="text-xs sm:text-sm text-w-70 mt-1">{option.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {ssoTypeTab === "saml" ? (
                /* SAML Configuration Panel */
                <div className="flex flex-col gap-4 pt-2 border-t border-border/50">
                  <div className="border border-border bg-bg/80 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowSamlGuide((prev) => !prev)}
                      className="w-full p-3 flex items-center justify-between gap-2 text-left hover:bg-w-5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
                    >
                      <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-primary text-lg">menu_book</span>
                        <div>
                          <p className="font-semibold text-xs sm:text-sm text-foreground">
                            IdP Setup Guidelines & Provider Configuration Instructions
                          </p>
                          <p className="text-[11px] text-w-70">
                            Click to view setup steps for AWS IAM Identity Center, Okta, Entra ID, Keycloak, & Authentik
                          </p>
                        </div>
                      </div>
                      <span
                        className="material-symbols-outlined text-w-70 transition-transform text-lg"
                        style={{ transform: showSamlGuide ? "rotate(180deg)" : "none" }}
                      >
                        expand_more
                      </span>
                    </button>

                    {showSamlGuide && (
                      <div className="p-4 border-t border-border bg-surface/30 text-xs text-foreground flex flex-col gap-3">
                        <div className="p-2.5 rounded border border-primary/20 bg-primary/5 text-primary text-xs">
                          <p className="font-semibold mb-1 flex items-center gap-1.5"><span className="material-symbols-outlined text-[16px]">key</span> Required Service Provider (SP) Values for your IdP Setup:</p>
                          <ul className="list-disc pl-4 space-y-1 font-mono text-[11px]">
                            <li>
                              <b>Assertion Consumer Service (ACS) URL:</b>{" "}
                              <code className="bg-bg px-1 py-0.5 rounded break-all">{samlAcsUrl}</code>
                            </li>
                            <li>
                              <b>SP Entity ID / Audience URI:</b>{" "}
                              <code className="bg-bg px-1 py-0.5 rounded break-all">{samlForm.samlIssuer || "urn:9router:sp"}</code>
                            </li>
                            <li>
                              <b>NameID Format:</b>{" "}
                              <code className="bg-bg px-1 py-0.5 rounded">EmailAddress</code> or <code className="bg-bg px-1 py-0.5 rounded">Unspecified</code>
                            </li>
                          </ul>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                          <div className="p-3 rounded border border-border bg-bg/50 flex flex-col gap-1.5">
                            <p className="font-semibold text-foreground flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-[16px] text-w-70">cloud</span> AWS IAM Identity Center
                            </p>
                            <ol className="list-decimal pl-4 text-w-70 space-y-1">
                              <li>Applications → <b>Add application</b> → Select <b>Add custom SAML 2.0 application</b>.</li>
                              <li>Set <b>Application ACS URL</b> to <code className="text-foreground font-mono">{samlAcsUrl}</code>.</li>
                              <li>Set <b>Application SAML audience</b> to <code className="text-foreground font-mono">{samlForm.samlIssuer || "urn:9router:sp"}</code>.</li>
                              <li>Under <i>Attribute mappings</i>, map <code className="text-foreground font-mono">Subject</code> or <code className="text-foreground font-mono">email</code> to <code className="text-foreground font-mono">${`{user:email}`}</code>.</li>
                              <li>Download <b>IAM Identity Center SAML metadata XML</b> file and use 1-Click Import below!</li>
                            </ol>
                          </div>

                          <div className="p-3 rounded border border-border bg-bg/50 flex flex-col gap-1.5">
                            <p className="font-semibold text-foreground flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-[16px] text-w-70">diamond</span> Microsoft Entra ID (Azure AD)
                            </p>
                            <ol className="list-decimal pl-4 text-w-70 space-y-1">
                              <li>Enterprise Applications → <b>New application</b> → <b>Create your own application</b>.</li>
                              <li>Select <b>Single sign-on</b> → <b>SAML</b>.</li>
                              <li><b>Identifier (Entity ID):</b> <code className="text-foreground font-mono">{samlForm.samlIssuer || "urn:9router:sp"}</code></li>
                              <li><b>Reply URL (ACS):</b> <code className="text-foreground font-mono">{samlAcsUrl}</code></li>
                              <li>Download <b>Federation Metadata XML</b> and import or copy X.509 Certificate.</li>
                            </ol>
                          </div>

                          <div className="p-3 rounded border border-border bg-bg/50 flex flex-col gap-1.5">
                            <p className="font-semibold text-foreground flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-[16px] text-w-70">verified_user</span> Okta / Auth0
                            </p>
                            <ol className="list-decimal pl-4 text-w-70 space-y-1">
                              <li>Applications → <b>Create App Integration</b> → Select <b>SAML 2.0</b>.</li>
                              <li><b>Single Sign-On URL:</b> <code className="text-foreground font-mono">{samlAcsUrl}</code></li>
                              <li><b>Audience URI (SP Entity ID):</b> <code className="text-foreground font-mono">{samlForm.samlIssuer || "urn:9router:sp"}</code></li>
                              <li>Name ID format: <i>EmailAddress</i>.</li>
                              <li>Download Identity Provider metadata XML or copy the X.509 cert.</li>
                            </ol>
                          </div>

                          <div className="p-3 rounded border border-border bg-bg/50 flex flex-col gap-1.5">
                            <p className="font-semibold text-foreground flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-[16px] text-w-70">shield</span> Keycloak / Authentik
                            </p>
                            <ol className="list-decimal pl-4 text-w-70 space-y-1">
                              <li>Clients → <b>Create client</b> → Select <b>SAML</b>.</li>
                              <li><b>Client ID:</b> <code className="text-foreground font-mono">{samlForm.samlIssuer || "urn:9router:sp"}</code></li>
                              <li><b>Master SAML Processing URL:</b> <code className="text-foreground font-mono">{samlAcsUrl}</code></li>
                              <li>Export SAML Descriptor XML or copy IDP Certificate PEM.</li>
                            </ol>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-3 border border-dashed border-primary/40 bg-primary/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm text-foreground">1-Click IdP Metadata XML Import</p>
                      <p className="text-xs text-w-70">Auto-fill SSO URL, Issuer & Cert from XML metadata</p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon="upload_file"
                      onClick={() => idpMetadataFileRef.current?.click()}
                    >
                      Upload Metadata XML
                    </Button>
                    <input
                      ref={idpMetadataFileRef}
                      type="file"
                      accept=".xml,application/xml,text/xml"
                      className="hidden"
                      onChange={handleIdpMetadataUpload}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">Single Sign-On Service URL (samlEntryPoint)</label>
                      <Input
                        placeholder="https://idp.example.com/app/saml/sso/..."
                        value={samlForm.samlEntryPoint}
                        onChange={(e) => updateSamlForm("samlEntryPoint", e.target.value)}
                        disabled={loading || samlLoading}
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">SP Entity ID / Audience (samlIssuer)</label>
                      <Input
                        placeholder="urn:9router:sp"
                        value={samlForm.samlIssuer}
                        onChange={(e) => updateSamlForm("samlIssuer", e.target.value)}
                        disabled={loading || samlLoading}
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <label className="font-medium text-sm sm:text-base">IdP X.509 Certificate (samlCert)</label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          icon="file_upload"
                          onClick={() => certFileRef.current?.click()}
                        >
                          Upload Certificate
                        </Button>
                        <input
                          ref={certFileRef}
                          type="file"
                          accept=".crt,.pem,.cer,text/plain"
                          className="hidden"
                          onChange={handleCertFileUpload}
                        />
                      </div>
                      <textarea
                        rows={4}
                        placeholder="-----BEGIN CERTIFICATE-----&#10;MIIC...&#10;-----END CERTIFICATE-----"
                        value={samlForm.samlCert}
                        onChange={(e) => updateSamlForm("samlCert", e.target.value)}
                        className="w-full p-2.5 border border-border bg-bg text-xs font-mono text-foreground focus:outline-none focus:border-primary"
                        disabled={loading || samlLoading}
                      />
                      <p className="text-xs text-w-70">Paste raw Base64 certificate or PEM block.</p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="flex flex-col gap-2">
                        <label className="font-medium text-sm sm:text-base">Login Button Label</label>
                        <Input
                          placeholder="Sign in with SAML SSO"
                          value={samlForm.samlLoginLabel}
                          onChange={(e) => updateSamlForm("samlLoginLabel", e.target.value)}
                          disabled={loading || samlLoading}
                        />
                      </div>

                      <div className="flex flex-col gap-2">
                        <label className="font-medium text-sm sm:text-base">Email Claim Attribute</label>
                        <Input
                          placeholder="email"
                          value={samlForm.samlAttributeEmail}
                          onChange={(e) => updateSamlForm("samlAttributeEmail", e.target.value)}
                          disabled={loading || samlLoading}
                        />
                      </div>

                      <div className="flex flex-col gap-2">
                        <label className="font-medium text-sm sm:text-base">Display Name Claim</label>
                        <Input
                          placeholder="name"
                          value={samlForm.samlAttributeName}
                          onChange={(e) => updateSamlForm("samlAttributeName", e.target.value)}
                          disabled={loading || samlLoading}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 p-3 border border-border bg-bg text-xs sm:text-sm text-w-70">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-foreground">ACS Callback URL</p>
                        <code className="block break-all font-mono text-xs">{samlAcsUrl}</code>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        icon="content_copy"
                        onClick={() => {
                          navigator.clipboard.writeText(samlAcsUrl);
                          setSamlStatus({ type: "success", message: "ACS URL copied to clipboard!" });
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/50">
                      <div>
                        <p className="font-medium text-foreground">SP XML Metadata</p>
                        <code className="block break-all font-mono text-xs">{samlMetadataUrl}</code>
                      </div>
                      <a
                        href={samlMetadataUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        download="9router-sp-metadata.xml"
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <span className="material-symbols-outlined text-[16px]">download</span>
                        Download XML
                      </a>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border/50">
                    <Button
                      type="button"
                      variant="primary"
                      loading={samlLoading}
                      onClick={() => saveSamlSettings(oidcForm.authMode)}
                      className="w-full sm:w-auto"
                    >
                      Save SAML settings
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      loading={samlTestLoading}
                      onClick={testSamlConnection}
                      className="w-full sm:w-auto"
                    >
                      Test SAML settings
                    </Button>
                  </div>

                  {samlTestStatus.message && (
                    <p className={`text-xs sm:text-sm ${samlTestStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                      {samlTestStatus.message}
                    </p>
                  )}

                  {samlStatus.message && (
                    <p className={`text-xs sm:text-sm ${samlStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                      {samlStatus.message}
                    </p>
                  )}
                </div>
              ) : (
                /* OIDC Panel */
                <div className="flex flex-col gap-4 pt-2 border-t border-border/50">
                  <div className="grid grid-cols-1 gap-4">
                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">Issuer URL</label>
                      <Input
                        placeholder="https://auth.example.com/application/o/9router/"
                        value={oidcForm.oidcIssuerUrl}
                        onChange={(e) => updateOidcForm("oidcIssuerUrl", e.target.value)}
                        disabled={loading || oidcLoading}
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">Client ID</label>
                      <Input
                        placeholder="9router-dashboard"
                        value={oidcForm.oidcClientId}
                        onChange={(e) => updateOidcForm("oidcClientId", e.target.value)}
                        disabled={loading || oidcLoading}
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">Client Secret</label>
                      <Input
                        type="password"
                        placeholder="Leave blank to keep existing secret"
                        value={oidcClientSecret}
                        onChange={(e) => setOidcClientSecret(e.target.value)}
                        disabled={loading || oidcLoading}
                      />
                      <p className="text-xs sm:text-sm text-w-70">This value is write-only after saving.</p>
                    </div>

                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">Scopes</label>
                      <Input
                        placeholder="openid profile email"
                        value={oidcForm.oidcScopes}
                        onChange={(e) => updateOidcForm("oidcScopes", e.target.value)}
                        disabled={loading || oidcLoading}
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <label className="font-medium text-sm sm:text-base">Login Button Label</label>
                      <Input
                        placeholder="Sign in with OIDC"
                        value={oidcForm.oidcLoginLabel}
                        onChange={(e) => updateOidcForm("oidcLoginLabel", e.target.value)}
                        disabled={loading || oidcLoading}
                      />
                    </div>
                  </div>

                  <div className="border border-border bg-bg p-3 text-xs sm:text-sm text-w-70">
                    <p className="font-medium text-foreground mb-1">Redirect URI</p>
                    <code className="block break-all font-mono">{oidcRedirectUri}</code>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border/50">
                    <Button type="button" variant="primary" loading={oidcLoading} onClick={() => saveOidcSettings()} className="w-full sm:w-auto">
                      Save OIDC settings
                    </Button>
                    <Button type="button" variant="outline" loading={oidcTestLoading} onClick={testOidcConnection} className="w-full sm:w-auto">
                      Test connection
                    </Button>
                  </div>

                  {oidcTestStatus.message && (
                    <p className={`text-xs sm:text-sm ${oidcTestStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                      {oidcTestStatus.message}
                    </p>
                  )}

                  {oidcStatus.message && (
                    <p className={`text-xs sm:text-sm ${oidcStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                      {oidcStatus.message}
                    </p>
                  )}
                </div>
              )}

              {settings.authMode === "oidc" || settings.authMode === "saml" || settings.authMode === "sso" ? (
                <p className="text-xs sm:text-sm text-warning">
                  SSO login ({settings.ssoType === "saml" ? "SAML 2.0" : "OIDC"}) is currently active. Password login is disabled until you switch back.
                </p>
              ) : null}

              {settings.authMode === "both" && (
                <p className="text-xs sm:text-sm text-warning">
                  Password and SSO login ({settings.ssoType === "saml" ? "SAML 2.0" : "OIDC"}) are both active.
                </p>
              )}
            </div>
          )}
        </Card>

        </>)}

        {section === "routing" && (<>
        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">route</span>
            </div>
            <h3 className="text-[13px] font-medium tracking-tight">Routing Strategy</h3>
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex items-start sm:items-center justify-between gap-4">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm sm:text-base">Round Robin</p>
                <p className="text-xs sm:text-sm text-w-70">
                  Cycle through accounts to distribute load
                </p>
              </div>
              <Toggle
                checked={settings.fallbackStrategy === "round-robin"}
                onChange={() => updateFallbackStrategy(settings.fallbackStrategy === "round-robin" ? "fill-first" : "round-robin")}
                disabled={loading}
              />
            </div>

            {settings.fallbackStrategy === "round-robin" && (
              <div className="flex items-start sm:items-center justify-between gap-4 pt-2 border-t border-border/50">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm sm:text-base">Sticky Limit</p>
                  <p className="text-xs sm:text-sm text-w-70">
                    Calls per account before switching
                  </p>
                </div>
                <Input
                  type="number"
                  min="1"
                  max="10"
                  value={settings.stickyRoundRobinLimit || 3}
                  onChange={(e) => updateStickyLimit(e.target.value)}
                  disabled={loading}
                  className="w-16 sm:w-20 text-center shrink-0"
                />
              </div>
            )}

            <div className="flex items-start sm:items-center justify-between gap-4 pt-4 border-t border-border/50">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm sm:text-base">Combo Round Robin</p>
                <p className="text-xs sm:text-sm text-w-70">
                  Cycle through providers in combos instead of always starting with first
                </p>
              </div>
              <Toggle
                checked={settings.comboStrategy === "round-robin"}
                onChange={() => updateComboStrategy(settings.comboStrategy === "round-robin" ? "fallback" : "round-robin")}
                disabled={loading}
              />
            </div>

            {settings.comboStrategy === "round-robin" && (
              <div className="flex items-center justify-between pt-2 border-t border-border/50">
                <div>
                  <p className="font-medium">Combo Sticky Limit</p>
                  <p className="text-sm text-w-70">
                    Calls per combo model before switching
                  </p>
                </div>
                <Input
                  type="number"
                  min="1"
                  max="100"
                  value={settings.comboStickyRoundRobinLimit || 1}
                  onChange={(e) => updateComboStickyLimit(e.target.value)}
                  disabled={loading}
                  className="w-20 text-center"
                />
              </div>
            )}

            <p className="text-xs text-w-70 italic pt-2 border-t border-border/50">
              {settings.fallbackStrategy === "round-robin"
                ? `Currently distributing requests across all available accounts with ${settings.stickyRoundRobinLimit || 3} calls per account.`
                : "Currently using accounts in priority order (Fill First)."}
              {settings.comboStrategy === "round-robin"
                ? ` Combos rotate after ${settings.comboStickyRoundRobinLimit || 1} call${(settings.comboStickyRoundRobinLimit || 1) === 1 ? "" : "s"} per model.`
                : " Combos always start with their first model."}
            </p>
          </div>
        </Card>

        </>)}

        {section === "network" && (<>
        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">wifi</span>
            </div>
            <h3 className="text-[13px] font-medium tracking-tight">Network</h3>
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-start sm:items-center justify-between gap-4">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm sm:text-base">Outbound Proxy</p>
                <p className="text-xs sm:text-sm text-w-70">Enable proxy for OAuth + provider outbound requests.</p>
              </div>
              <Toggle
                checked={settings.outboundProxyEnabled === true}
                onChange={() => updateOutboundProxyEnabled(!(settings.outboundProxyEnabled === true))}
                disabled={loading || proxyLoading}
              />
            </div>

            {settings.outboundProxyEnabled === true && (
              <form onSubmit={updateOutboundProxy} className="flex flex-col gap-4 pt-2 border-t border-border/50">
                <div className="flex flex-col gap-2">
                  <label className="font-medium text-sm sm:text-base">Proxy URL</label>
                  <Input
                    placeholder="http://127.0.0.1:7897"
                    value={proxyForm.outboundProxyUrl}
                    onChange={(e) => setProxyForm((prev) => ({ ...prev, outboundProxyUrl: e.target.value }))}
                    disabled={loading || proxyLoading}
                  />
                  <p className="text-xs sm:text-sm text-w-70">Leave empty to inherit existing env proxy (if any).</p>
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t border-border/50">
                  <label className="font-medium text-sm sm:text-base">No Proxy</label>
                  <Input
                    placeholder="localhost,127.0.0.1"
                    value={proxyForm.outboundNoProxy}
                    onChange={(e) => setProxyForm((prev) => ({ ...prev, outboundNoProxy: e.target.value }))}
                    disabled={loading || proxyLoading}
                  />
                  <p className="text-xs sm:text-sm text-w-70">Comma-separated hostnames/domains to bypass the proxy.</p>
                </div>

                <div className="pt-2 border-t border-border/50 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    loading={proxyTestLoading}
                    disabled={loading || proxyLoading}
                    onClick={testOutboundProxy}
                    className="w-full sm:w-auto"
                  >
                    Test proxy URL
                  </Button>
                  <Button type="submit" variant="primary" loading={proxyLoading} className="w-full sm:w-auto">
                    Apply
                  </Button>
                </div>
              </form>
            )}

            {proxyStatus.message && (
              <p className={`text-xs sm:text-sm ${proxyStatus.type === "error" ? "text-danger" : "text-highlight"} pt-2 border-t border-border/50`}>
                {proxyStatus.message}
              </p>
            )}
          </div>
        </Card>

        </>)}

        {section === "notifications" && (<>
        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">campaign</span>
            </div>
            <h3 className="text-[13px] font-medium tracking-tight">Claude Discord alerts</h3>
          </div>
          <div className="flex items-start sm:items-center justify-between gap-4 mb-4">
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm sm:text-base">Notify on Claude resets</p>
              <p className="text-xs sm:text-sm text-w-70">
                One webhook for every Claude account. Sends when the weekly limit resets early, or when Claude grants a reset token. Uses the usage reads the router already makes.
              </p>
            </div>
            <Toggle
              checked={discordForm.enabled}
              onChange={(enabled) => setDiscordForm((prev) => ({ ...prev, enabled }))}
              disabled={loading}
            />
          </div>
          <div className="flex flex-col gap-3">
            <Input
              label="Webhook URL"
              type="url"
              value={discordForm.webhookUrl}
              onChange={(e) => setDiscordForm((prev) => ({ ...prev, webhookUrl: e.target.value }))}
              placeholder="https://discord.com/api/webhooks/…"
              disabled={loading}
            />
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Ping roles</span>
              <RoleIdEditor
                ids={parseRoleList(discordForm.roleIds)}
                draft={discordRoleDraft}
                onDraft={setDiscordRoleDraft}
                onAdd={addDiscordRole}
                onRemove={removeDiscordRole}
                disabled={loading}
              />
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-w-70">Message</span>
              <textarea
                value={discordForm.content}
                onChange={(e) => setDiscordForm((prev) => ({ ...prev, content: e.target.value }))}
                maxLength={1500}
                rows={3}
                disabled={loading}
                className="w-full px-2.5 py-2 text-[13px] text-foreground bg-bg border border-border placeholder:text-text-subtle focus:outline-none focus:border-brand-500/70 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50"
              />
              <span className="text-[11px] text-text-subtle">{"{summary}"} becomes one line per account. You can also write {"<@&roleId>"} here. The embed carries the details.</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button type="button" variant="primary" loading={discordLoading} onClick={saveDiscordAlerts} disabled={loading}>
                Save
              </Button>
              <Button type="button" variant="outline" loading={discordTestLoading} onClick={testDiscordAlerts} disabled={loading}>
                Send test
              </Button>
            </div>
            {discordStatus.message && (
              <p className={`text-xs sm:text-sm ${discordStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                {discordStatus.message}
              </p>
            )}
          </div>
        </Card>

        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">terminal</span>
            </div>
            <h3 className="text-[13px] font-medium tracking-tight">Codex Discord alerts</h3>
          </div>
          <div className="flex items-start sm:items-center justify-between gap-4 mb-4">
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm sm:text-base">Notify on Codex resets</p>
              <p className="text-xs sm:text-sm text-w-70">
                Sends when the Codex weekly limit resets early, or when the 5h window is cut short. Uses the usage reads the router already makes and a 10 minute background check.
              </p>
            </div>
            <Toggle
              checked={codexForm.enabled}
              onChange={(enabled) => setCodexForm((prev) => ({ ...prev, enabled }))}
              disabled={loading}
            />
          </div>
          <div className="flex flex-col gap-3">
            <Input
              label="Webhook URL"
              type="url"
              value={codexForm.webhookUrl}
              onChange={(e) => setCodexForm((prev) => ({ ...prev, webhookUrl: e.target.value }))}
              placeholder="Leave empty to use the Claude webhook"
              disabled={loading}
            />
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Ping roles</span>
              <RoleIdEditor
                ids={parseRoleList(codexForm.roleIds)}
                draft={codexRoleDraft}
                onDraft={setCodexRoleDraft}
                onAdd={addCodexRole}
                onRemove={removeCodexRole}
                disabled={loading}
              />
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-w-70">Message</span>
              <textarea
                value={codexForm.content}
                onChange={(e) => setCodexForm((prev) => ({ ...prev, content: e.target.value }))}
                maxLength={1500}
                rows={3}
                disabled={loading}
                className="w-full px-2.5 py-2 text-[13px] text-foreground bg-bg border border-border placeholder:text-text-subtle focus:outline-none focus:border-brand-500/70 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50"
              />
              <span className="text-[11px] text-text-subtle">{"{summary}"} becomes one line per account. You can also write {"<@&roleId>"} here. The embed carries the details.</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button type="button" variant="primary" loading={codexLoading} onClick={saveCodexAlerts} disabled={loading}>
                Save
              </Button>
              <Button type="button" variant="outline" loading={codexTestLoading} onClick={testCodexAlerts} disabled={loading}>
                Send test
              </Button>
            </div>
            {codexStatus.message && (
              <p className={`text-xs sm:text-sm ${codexStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                {codexStatus.message}
              </p>
            )}
          </div>
        </Card>

        </>)}

        {section === "data" && (<>
        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">monitoring</span>
            </div>
            <h3 className="text-[13px] font-medium tracking-tight">Observability</h3>
          </div>
          <div className="flex items-start sm:items-center justify-between gap-4">
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm sm:text-base">Enable Observability</p>
              <p className="text-xs sm:text-sm text-w-70">
                Record request details for inspection in the logs view
              </p>
            </div>
            <Toggle
              checked={observabilityEnabled}
              onChange={updateObservabilityEnabled}
              disabled={loading}
            />
          </div>
        </Card>

        <Card className="flex h-full flex-col">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-w-5 text-icon shrink-0">
              <span className="material-symbols-outlined text-[20px]">database</span>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-[13px] font-medium tracking-tight">Database backup</h3>
              <p className="text-xs text-w-70">Export or restore the full database as JSON</p>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-2 mt-auto">
              <Button
                variant="secondary"
                icon="download"
                onClick={() => setDbAuth({ open: true, mode: "export", password: "" })}
                loading={dbLoading}
                className="w-full sm:w-auto"
              >
                Download Backup
              </Button>
              <Button
                variant="outline"
                icon="upload"
                onClick={() => importFileRef.current?.click()}
                disabled={dbLoading}
                className="w-full sm:w-auto"
              >
                Import Backup
              </Button>
              <input
                ref={importFileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={handleImportDatabase}
              />
            </div>
            {dbStatus.message && (
              <p className={`text-sm ${dbStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
                {dbStatus.message}
              </p>
            )}
          </div>
        </Card>
        </>)}

        {section === "system" && (<>
        <Card className="flex h-full flex-col gap-4">
          <h3 className="text-[13px] font-medium">This router</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[13px]">
            <dt className="text-w-70">Version</dt>
            <dd className="font-mono text-foreground">{settings.appVersion || APP_CONFIG.version}</dd>
            <dt className="text-w-70">Opened from</dt>
            <dd className="text-foreground">{isRemoteHost ? "Another device" : "This machine"}</dd>
          </dl>
          <Button variant="secondary" icon="logout" onClick={handleLogout} className="mt-auto self-start">Log out</Button>
        </Card>
        <Card className="flex h-full flex-col gap-4 border-danger/30">
          <h3 className="text-[13px] font-medium text-danger">Danger area</h3>
          <p className="text-[13px] text-w-70">Shutting down stops every running answer. The dashboard cannot start the router again.</p>
          <Button variant="danger" icon="power_settings_new" onClick={() => setShutdownOpen(true)} className="mt-auto self-start">Shut down router</Button>
        </Card>
        </>)}
      </div>
      </div>
      )}

      <ConfirmModal
        isOpen={shutdownOpen}
        onClose={() => setShutdownOpen(false)}
        onConfirm={handleShutdown}
        title="Shut down the router?"
        message="All running answers stop and no client can reach the router until it is started on the server."
        confirmText="Shut down"
        cancelText="Cancel"
        variant="danger"
        loading={isShuttingDown}
      />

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
        <p className="text-w-70 mb-3 text-sm">
          Enter your current password to {dbAuth.mode === "export" ? "export" : "import"} the database.
        </p>
        <Input
          type="password"
          value={dbAuth.password}
          onChange={(e) => setDbAuth((s) => ({ ...s, password: e.target.value }))}
          onKeyDown={(e) => { if (e.key === "Enter" && dbAuth.password) handleDbAuthConfirm(); }}
          placeholder="Current password"
          autoFocus
        />
      </Modal>
    </div>
  );
}
