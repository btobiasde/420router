// Watches Codex usage the router already fetched, plus a light staggered
// background check so a weekly reset is seen without an open limits page.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/lib/dataDir.js";
import { postDiscordWebhook } from "@/shared/services/claudeDiscordAlerts.js";
import {
  DEFAULT_CODEX_DISCORD_CONTENT,
  buildDiscordPayload,
  detectResetEvents,
  resolveWebhookUrl,
  sampleResetEvent,
  sanitizeDiscordAlertSettings,
  snapshotFromUsage,
} from "@/shared/services/resetAlertModel.js";

const BATCH_MS = 2000;
const SAVE_MS = 1000;
const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const CHECK_INITIAL_MS = 60 * 1000;
const CHECK_STAGGER_MS = 30 * 1000;

export function defaultCodexDiscordAlerts() {
  return {
    enabled: false,
    webhookUrl: "",
    roleIds: "",
    content: DEFAULT_CODEX_DISCORD_CONTENT,
  };
}

// An empty webhook is allowed: it means "use the Claude webhook".
export function sanitizeCodexDiscordAlerts(input) {
  return sanitizeDiscordAlertSettings(input, {
    defaultContent: DEFAULT_CODEX_DISCORD_CONTENT,
    requireWebhook: false,
  });
}

function state() {
  return globalThis.__codexDiscordAlerts ??= {
    config: defaultCodexDiscordAlerts(),
    webhookUrl: "",
    accounts: null,
    saveTimer: null,
    sendTimer: null,
    pending: [],
    checkTimer: null,
    checkRunning: false,
  };
}

function baselineFile() {
  return path.join(DATA_DIR, "codex-discord-alerts.json");
}

function ensureLoaded() {
  const g = state();
  if (g.accounts) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(baselineFile(), "utf8"));
    g.accounts = parsed?.accounts && typeof parsed.accounts === "object" ? parsed.accounts : {};
  } catch {
    g.accounts = {};
  }
}

function scheduleSave() {
  const g = state();
  if (g.saveTimer) return;
  g.saveTimer = setTimeout(() => {
    g.saveTimer = null;
    try {
      const file = baselineFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ accounts: state().accounts || {} }));
      fs.renameSync(tmp, file);
    } catch (error) {
      console.warn(`[CodexDiscord] baseline save failed: ${error.message}`);
    }
  }, SAVE_MS);
  g.saveTimer.unref?.();
}

function sameSnapshot(left, right) {
  if (!left || !right) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => {
    const a = left[key];
    const b = right[key];
    return Boolean(b) && a.used === b.used && a.resetAt === b.resetAt && a.kind === b.kind;
  });
}

function stopBackgroundChecks() {
  const g = state();
  if (g.checkTimer) {
    clearTimeout(g.checkTimer);
    g.checkTimer = null;
  }
}

function scheduleBackgroundChecks(delayMs = CHECK_INTERVAL_MS) {
  const g = state();
  if (g.checkTimer || g.checkRunning) return;
  g.checkTimer = setTimeout(() => {
    g.checkTimer = null;
    runBackgroundChecks().finally(() => {
      if (state().config?.enabled) scheduleBackgroundChecks();
    });
  }, delayMs);
  g.checkTimer.unref?.();
}

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

// Codex usage is otherwise only fetched when someone opens the limits page,
// so this check is the only chance to see a reset in the background.
async function runBackgroundChecks() {
  const g = state();
  if (!g.config?.enabled || !g.webhookUrl || g.checkRunning) return;
  g.checkRunning = true;
  try {
    const [{ getProviderConnections }, { getCodexUsage }, { resolveConnectionProxyConfig }] = await Promise.all([
      import("@/lib/localDb"),
      import("open-sse/services/usage/codex.js"),
      import("@/lib/network/connectionProxy"),
    ]);
    const connections = (await getProviderConnections({ provider: "codex", isActive: true }))
      .filter((connection) => connection.authType === "oauth" && connection.accessToken);
    for (let index = 0; index < connections.length; index++) {
      if (!state().config?.enabled) return;
      const connection = connections[index];
      try {
        const proxyConfig = await resolveConnectionProxyConfig(connection.providerSpecificData);
        const proxyOptions = {
          connectionProxyEnabled: proxyConfig.connectionProxyEnabled === true,
          connectionProxyUrl: proxyConfig.connectionProxyUrl || "",
          connectionNoProxy: proxyConfig.connectionNoProxy || "",
          vercelRelayUrl: proxyConfig.vercelRelayUrl || "",
          strictProxy: false,
        };
        const usage = await getCodexUsage(connection.accessToken, proxyOptions);
        if (usage?.quotas) {
          observeCodexUsage({
            id: connection.id,
            name: connection.name || connection.email || connection.id,
            usage,
          });
        }
      } catch (error) {
        console.warn(`[CodexDiscord] check failed for ${connection.id}: ${error.message}`);
      }
      if (index < connections.length - 1) await sleep(CHECK_STAGGER_MS);
    }
  } catch (error) {
    console.warn(`[CodexDiscord] background check failed: ${error.message}`);
  } finally {
    g.checkRunning = false;
  }
}

export function configureCodexDiscordAlerts(settings) {
  const g = state();
  try {
    g.config = sanitizeCodexDiscordAlerts(settings?.codexDiscordAlerts || {});
  } catch {
    g.config = defaultCodexDiscordAlerts();
  }
  g.webhookUrl = resolveWebhookUrl(g.config.webhookUrl, settings?.claudeDiscordAlerts?.webhookUrl);
  if (!g.config.enabled || !g.webhookUrl) {
    stopBackgroundChecks();
    if (g.sendTimer) {
      clearTimeout(g.sendTimer);
      g.sendTimer = null;
      g.pending = [];
    }
    return;
  }
  scheduleBackgroundChecks(CHECK_INITIAL_MS);
}

// Called only after a fresh Codex usage response, never on an error read.
export function observeCodexUsage({ id, name, usage } = {}) {
  if (!id || !usage?.quotas) return;
  const g = state();
  if (!g.config?.enabled || !g.webhookUrl) return;
  ensureLoaded();
  const now = Date.now();
  const next = snapshotFromUsage(usage, { weeklyKey: "weekly", sessionKey: "session" });
  const prev = g.accounts[id] || null;
  if (!prev) {
    g.accounts[id] = next;
    scheduleSave();
    return;
  }
  const events = detectResetEvents(prev, usage, now, {
    accountName: name || id,
    provider: "Codex",
    weeklyKey: "weekly",
    sessionKey: "session",
  });
  if (!sameSnapshot(prev, next)) {
    g.accounts[id] = next;
    scheduleSave();
  }
  if (events.length) queueEvents(events);
}

function queueEvents(events) {
  const g = state();
  g.pending.push(...events);
  if (g.sendTimer) return;
  g.sendTimer = setTimeout(() => {
    g.sendTimer = null;
    flushPending().catch((error) => {
      console.warn(`[CodexDiscord] webhook failed: ${error.message}`);
    });
  }, BATCH_MS);
  g.sendTimer.unref?.();
}

async function flushPending() {
  const g = state();
  const events = g.pending.splice(0, g.pending.length);
  if (!g.config.enabled || !g.webhookUrl || events.length === 0) return;
  for (let index = 0; index < events.length; index += 10) {
    const payload = buildDiscordPayload({
      content: g.config.content,
      roleIds: g.config.roleIds,
      events: events.slice(index, index + 10),
    });
    await postDiscordWebhook(g.webhookUrl, payload);
  }
}

export async function sendCodexDiscordTest(settings, webhookUrl) {
  const config = sanitizeCodexDiscordAlerts({ ...settings, enabled: true });
  const target = resolveWebhookUrl(webhookUrl ?? config.webhookUrl, settings?.claudeWebhookUrl);
  if (!target) {
    const error = new Error("No Discord webhook configured");
    error.status = 400;
    throw error;
  }
  const payload = buildDiscordPayload({
    content: config.content,
    roleIds: config.roleIds,
    events: [sampleResetEvent({ provider: "Codex", windowLabel: "Weekly" })],
  });
  await postDiscordWebhook(target, payload);
}

function installObserver() {
  globalThis.__codexUsageObserver = (info) => {
    try {
      observeCodexUsage(info);
    } catch (error) {
      console.warn(`[CodexDiscord] observe failed: ${error.message}`);
    }
  };
}

installObserver();
