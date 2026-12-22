// Watches Claude usage the router already fetched. No extra Anthropic calls.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/lib/dataDir.js";
import {
  buildDiscordPayload,
  defaultClaudeDiscordAlerts,
  detectClaudeAlertEvents,
  sampleClaudeDiscordEvent,
  sanitizeClaudeDiscordAlerts,
  snapshotFromUsage,
} from "@/shared/services/claudeDiscordAlertModel.js";

const BATCH_MS = 2000;
const SAVE_MS = 1000;
const WEBHOOK_TIMEOUT_MS = 8000;

function state() {
  return globalThis.__claudeDiscordAlerts ??= {
    config: defaultClaudeDiscordAlerts(),
    accounts: null,
    saveTimer: null,
    sendTimer: null,
    pending: [],
  };
}

function baselineFile() {
  return path.join(DATA_DIR, "claude-discord-alerts.json");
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
      console.warn(`[ClaudeDiscord] baseline save failed: ${error.message}`);
    }
  }, SAVE_MS);
  g.saveTimer.unref?.();
}

function sameSnapshot(left, right) {
  if (!left || !right) return false;
  if (left.weeklyResetAt !== right.weeklyResetAt || left.weeklyUsed !== right.weeklyUsed) return false;
  const leftIds = Object.keys(left.grants || {});
  const rightIds = Object.keys(right.grants || {});
  if (leftIds.length !== rightIds.length) return false;
  return leftIds.every((id) => left.grants[id] === right.grants[id]);
}

export function configureClaudeDiscordAlerts(settings) {
  const g = state();
  try {
    g.config = sanitizeClaudeDiscordAlerts(settings?.claudeDiscordAlerts || {});
  } catch {
    g.config = defaultClaudeDiscordAlerts();
  }
  if (!g.config.enabled && g.sendTimer) {
    clearTimeout(g.sendTimer);
    g.sendTimer = null;
    g.pending = [];
  }
}

// Called only after a fresh Claude usage response, never on a cache hit.
export function observeClaudeUsage({ id, name, usage } = {}) {
  if (!id || !usage?.quotas) return;
  const g = state();
  if (!g.config?.enabled || !g.config.webhookUrl) return;
  ensureLoaded();
  const now = Date.now();
  const next = snapshotFromUsage(usage, now);
  const prev = g.accounts[id] || null;
  if (!prev) {
    g.accounts[id] = next;
    scheduleSave();
    return;
  }
  const events = detectClaudeAlertEvents(prev, usage, now, name || id);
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
      console.warn(`[ClaudeDiscord] webhook failed: ${error.message}`);
    });
  }, BATCH_MS);
  g.sendTimer.unref?.();
}

async function flushPending() {
  const g = state();
  const events = g.pending.splice(0, g.pending.length);
  if (!g.config.enabled || !g.config.webhookUrl || events.length === 0) return;
  for (let index = 0; index < events.length; index += 10) {
    const payload = buildDiscordPayload({
      content: g.config.content,
      roleIds: g.config.roleIds,
      events: events.slice(index, index + 10),
    });
    await postDiscordWebhook(g.config.webhookUrl, payload);
  }
}

export async function sendClaudeDiscordTest(settings) {
  const config = sanitizeClaudeDiscordAlerts({ ...settings, enabled: true });
  const payload = buildDiscordPayload({
    content: config.content,
    roleIds: config.roleIds,
    events: [sampleClaudeDiscordEvent()],
  });
  await postDiscordWebhook(config.webhookUrl, payload);
}

export async function postDiscordWebhook(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.status || response.status < 200 || response.status >= 300) {
      const error = new Error(`Discord webhook returned ${response.status || "a redirect"}`);
      error.status = 502;
      throw error;
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeout = new Error("Discord webhook timed out");
      timeout.status = 502;
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function installObserver() {
  globalThis.__claudeUsageObserver = (info) => {
    try {
      observeClaudeUsage(info);
    } catch (error) {
      console.warn(`[ClaudeDiscord] observe failed: ${error.message}`);
    }
  };
}

installObserver();

export { sanitizeClaudeDiscordAlerts };
