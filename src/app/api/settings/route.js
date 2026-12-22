import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { applyOutboundProxyEnv } from "@/lib/network/outboundProxy";
import { resetComboRotation } from "open-sse/services/combo.js";
import bcrypt from "bcryptjs";
import { verifyDashboardPassword } from "@/lib/auth/dashboardSession";
import { readSession } from "@/lib/auth/currentUser";
import { setUserPassword, verifyUserPassword } from "@/lib/db/repos/usersRepo.js";
import { configureClaudeDiscordAlerts, sanitizeClaudeDiscordAlerts } from "@/shared/services/claudeDiscordAlerts.js";
import { configureCodexDiscordAlerts, sanitizeCodexDiscordAlerts } from "@/shared/services/codexDiscordAlerts.js";
import { isMaskedWebhook, maskWebhookUrl } from "@/shared/services/resetAlertModel.js";
import { normalizeDiscordAdminIds } from "@/lib/auth/discord";
import { getAppVersion } from "@/lib/db/version.js";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SETTINGS_RESPONSE_HEADERS = {
  "Cache-Control": "no-store"
};

// Secrets must never be mass-assigned from request body (CWE-915)
const PROTECTED_SETTING_KEYS = ["password", "mitmSudoEncrypted"];

export async function GET() {
  try {
    const settings = await getSettings();
    const { password, oidcClientSecret, discordClientSecret, ...safeSettings } = settings;
    safeSettings.oidcConfigured = !!(safeSettings.oidcIssuerUrl && safeSettings.oidcClientId && oidcClientSecret);
    safeSettings.discordConfigured = !!(safeSettings.discordClientId && discordClientSecret);
    safeSettings.discordEnvOverride = {
      clientId: !!(process.env.DISCORD_CLIENT_ID || "").trim(),
      clientSecret: !!(process.env.DISCORD_CLIENT_SECRET || "").trim(),
      adminIds: !!(process.env.DISCORD_ADMIN_IDS || "").trim(),
    };

    const enableRequestLogs = process.env.ENABLE_REQUEST_LOGS === "true";
    const enableTranslator = process.env.ENABLE_TRANSLATOR === "true";

    for (const key of ["claudeDiscordAlerts", "codexDiscordAlerts"]) {
      if (safeSettings[key] && typeof safeSettings[key] === "object") {
        safeSettings[key] = { ...safeSettings[key], webhookUrl: maskWebhookUrl(safeSettings[key].webhookUrl) };
      }
    }

    return NextResponse.json({
      ...safeSettings,
      enableRequestLogs,
      enableTranslator,
      hasPassword: !!password,
      appVersion: getAppVersion()
    }, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error getting settings:", error);
    return NextResponse.json({ error: "Failed to load settings" }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();

    // Strip protected secrets before any internal handling sets them
    for (const key of PROTECTED_SETTING_KEYS) delete body[key];

    // Login is mandatory; disabling it needs an explicit deployment opt-in.
    if (body.requireLogin === false && process.env.ALLOW_DISABLE_LOGIN !== "true") {
      return NextResponse.json({ error: "Login cannot be disabled" }, { status: 400 });
    }

    // The masked webhook from GET must never overwrite the stored one.
    const alertKeys = ["claudeDiscordAlerts", "codexDiscordAlerts"];
    const alertSanitizers = {
      claudeDiscordAlerts: sanitizeClaudeDiscordAlerts,
      codexDiscordAlerts: sanitizeCodexDiscordAlerts,
    };
    const storedAlerts = alertKeys.some((key) => Object.prototype.hasOwnProperty.call(body, key))
      ? await getSettings()
      : null;
    for (const key of alertKeys) {
      if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
      try {
        const input = isMaskedWebhook(body[key]?.webhookUrl)
          ? { ...body[key], webhookUrl: storedAlerts?.[key]?.webhookUrl || "" }
          : body[key];
        body[key] = alertSanitizers[key](input);
      } catch (error) {
        return NextResponse.json({ error: error.message }, { status: error.status || 400 });
      }
    }

    // If updating password, hash it
    if (body.newPassword) {
      const settings = await getSettings();
      const currentHash = settings.password;

      // Verify current password if it exists
      if (currentHash) {
        if (!body.currentPassword) {
          return NextResponse.json({ error: "Current password required" }, { status: 400 });
        }
        const isValid = await bcrypt.compare(body.currentPassword, currentHash);
        if (!isValid) {
          return NextResponse.json({ error: "Invalid current password" }, { status: 401 });
        }
      } else {
        // No settings hash yet: the admin logs in with INITIAL_PASSWORD or the
        // seeded admin user's own password, so one of those must match.
        const session = await readSession();
        const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
        const isValid = await verifyDashboardPassword(current)
          || (session?.username ? !!(await verifyUserPassword(session.username, current)) : false);
        if (!isValid) {
          return NextResponse.json({ error: "Invalid current password" }, { status: 401 });
        }
      }

      const salt = await bcrypt.genSalt(10);
      body.password = await bcrypt.hash(body.newPassword, salt);
      // The admin user row has its own hash (username login), keep both in sync
      // so the old password stops working on every login path.
      const session = await readSession();
      if (session?.userId) await setUserPassword(session.userId, body.newPassword);
      delete body.newPassword;
      delete body.currentPassword;
    }

    if (Object.prototype.hasOwnProperty.call(body, "oidcClientSecret")) {
      if (!body.oidcClientSecret || !String(body.oidcClientSecret).trim()) {
        delete body.oidcClientSecret;
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, "discordClientSecret")) {
      if (!body.discordClientSecret || !String(body.discordClientSecret).trim()) {
        delete body.discordClientSecret;
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, "discordAdminIds")) {
      try {
        body.discordAdminIds = normalizeDiscordAdminIds(body.discordAdminIds);
      } catch (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
    }

    const settings = await updateSettings(body);
    if (Object.prototype.hasOwnProperty.call(body, "claudeDiscordAlerts")) {
      configureClaudeDiscordAlerts(settings);
    }
    if (alertKeys.some((key) => Object.prototype.hasOwnProperty.call(body, key))) {
      configureCodexDiscordAlerts(settings);
    }

    // Apply outbound proxy settings immediately (no restart required)
    if (
      Object.prototype.hasOwnProperty.call(body, "outboundProxyEnabled") ||
      Object.prototype.hasOwnProperty.call(body, "outboundProxyUrl") ||
      Object.prototype.hasOwnProperty.call(body, "outboundNoProxy")
    ) {
      applyOutboundProxyEnv(settings);
    }

    // Invalidate combo rotation state when strategy settings change
    if (
      Object.prototype.hasOwnProperty.call(body, "comboStrategy") ||
      Object.prototype.hasOwnProperty.call(body, "comboStickyRoundRobinLimit") ||
      Object.prototype.hasOwnProperty.call(body, "comboStrategies")
    ) {
      resetComboRotation();
    }

    if (
      Object.prototype.hasOwnProperty.call(body, "claudeAutoPing") ||
      Object.prototype.hasOwnProperty.call(body, "codexAutoPing")
    ) {
      // Keep the scheduler absent when no account opted in; load its provider graph only on demand.
      import("@/shared/services/quotaAutoPing")
        .then(({ configureQuotaAutoPing }) => {
          configureQuotaAutoPing(settings);
        })
        .catch((error) => console.warn("[AutoPing] settings update failed:", error.message));
    }

    const { password, oidcClientSecret, discordClientSecret, ...safeSettings } = settings;
    safeSettings.oidcConfigured = !!(safeSettings.oidcIssuerUrl && safeSettings.oidcClientId && oidcClientSecret);
    safeSettings.discordConfigured = !!(safeSettings.discordClientId && discordClientSecret);
    safeSettings.discordEnvOverride = {
      clientId: !!(process.env.DISCORD_CLIENT_ID || "").trim(),
      clientSecret: !!(process.env.DISCORD_CLIENT_SECRET || "").trim(),
      adminIds: !!(process.env.DISCORD_ADMIN_IDS || "").trim(),
    };
    return NextResponse.json(safeSettings, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error updating settings:", error);
    return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
  }
}
