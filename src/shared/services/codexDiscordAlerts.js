// Watches Codex usage the router already fetched, plus a light staggered
// background check so a weekly reset is seen without an open limits page.
// Every change goes to the event log, Discord is optional.
import {
  DEFAULT_CODEX_DISCORD_CONTENT,
  RESET_JITTER_MS,
  RESET_TOLERANCE_MS,
  buildDiscordPayload,
  resetNotification,
  sampleResetEvent,
  sanitizeDiscordAlertSettings,
  snapshotFromUsage,
  webhooksOf,
} from "@/shared/services/resetAlertModel.js";
import { anyDrop, carryDeadline, detectWindowEvents, isLongWindow, sameReading, tokenEvent } from "@/shared/services/limitEventModel.js";
import { recordEvents } from "@/shared/services/limitEventRecorder.js";
import { READ_AT_SAVE_MS, loadBaseline, scheduleBaselineSave } from "@/shared/services/alertBaseline.js";
import { deliverToWebhooks, sendAlerts } from "@/shared/services/discordWebhooks.js";

const BATCH_MS = 2000;
const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const CONFIRM_MIN_MS = 30 * 1000;
const CONFIRM_MAX_MS = 2 * CHECK_INTERVAL_MS;
const CHECK_INITIAL_MS = 60 * 1000;
const CHECK_STAGGER_MS = 30 * 1000;
const BASELINE_FILE = "codex-discord-alerts.json";
const TAG = "CodexDiscord";
const PAYLOAD_EVENTS = 10;
const TOKEN = { id: "codex-reset-credit", label: "Rate limit reset" };

export function defaultCodexDiscordAlerts() {
  return {
    enabled: false,
    webhookUrl: "",
    webhooks: [],
    roleIds: "",
    content: DEFAULT_CODEX_DISCORD_CONTENT,
  };
}

// An empty list is allowed: it means "use the Claude webhooks".
export function sanitizeCodexDiscordAlerts(input) {
  return sanitizeDiscordAlertSettings(input, {
    defaultContent: DEFAULT_CODEX_DISCORD_CONTENT,
    requireWebhook: false,
  });
}

function state() {
  return globalThis.__codexDiscordAlerts ??= {
    config: defaultCodexDiscordAlerts(),
    webhooks: [],
    accounts: null,
    saveTimer: null,
    sendTimer: null,
    pending: [],
    checkTimer: null,
    checkRunning: false,
  };
}

export function getCodexBaseline() {
  return loadBaseline(state(), BASELINE_FILE);
}

// Baseline entries also carry "tokens" and "readAt" next to the windows.
export function codexWindows(entry) {
  return Object.fromEntries(Object.entries(entry || {})
    .filter(([, window]) => window?.kind)
    .map(([name, window]) => [name, {
      ...window,
      long: window.long ?? window.kind === "weekly",
      main: name === "weekly" || name === "session",
    }]));
}

function scheduleBackgroundChecks(delayMs = CHECK_INTERVAL_MS) {
  const g = state();
  if (g.checkTimer || g.checkRunning) return;
  g.checkTimer = setTimeout(() => {
    g.checkTimer = null;
    runCodexChecks().finally(() => scheduleBackgroundChecks());
  }, delayMs);
  g.checkTimer.unref?.();
}

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

// Expiry dates need their own request, so only when the token count changed
// or they are not known yet.
async function withExpiries(connection, usage, proxyOptions, getCredits) {
  const count = usage.resetCredits?.availableCount;
  const known = getCodexBaseline()[connection.id]?.tokens;
  if (usage.resetCredits?.unknown || !(count > 0) || (known?.count === count && known.expiries)) return usage;
  try {
    const details = await getCredits(connection.accessToken, proxyOptions, connection.providerSpecificData);
    const expiries = details.credits.filter((credit) => credit.status === "available" && credit.expiresAt)
      .map((credit) => credit.expiresAt).sort();
    return { ...usage, resetCredits: { ...usage.resetCredits, expiries } };
  } catch (error) {
    console.warn(`[${TAG}] reset token details failed for ${connection.id}: ${error.message}`);
    return usage;
  }
}

// Codex usage is otherwise only fetched when someone opens the limits page,
// so this check is the only chance to see a reset in the background.
export async function runCodexChecks() {
  const g = state();
  if (g.checkRunning || globalThis.__liveSessions?.draining) return;
  g.checkRunning = true;
  try {
    const { getProviderConnections } = await import("@/lib/localDb");
    const connections = (await getProviderConnections({ provider: "codex", isActive: true }))
      .filter((connection) => connection.authType === "oauth" && connection.accessToken);
    if (!connections.length) return;
    const [{ getCodexUsage, getCodexRateLimitResetCredits }, { resolveConnectionProxyConfig }] = await Promise.all([
      import("open-sse/services/usage/codex.js"),
      import("@/lib/network/connectionProxy"),
    ]);
    for (let index = 0; index < connections.length; index++) {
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
          await observeCodexUsage({
            id: connection.id,
            name: connection.name || connection.email || connection.id,
            usage: await withExpiries(connection, usage, proxyOptions, getCodexRateLimitResetCredits),
          });
        }
      } catch (error) {
        console.warn(`[${TAG}] check failed for ${connection.id}: ${error.message}`);
      }
      if (index < connections.length - 1) await sleep(CHECK_STAGGER_MS);
    }
  } catch (error) {
    console.warn(`[${TAG}] background check failed: ${error.message}`);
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
  const own = webhooksOf(g.config);
  g.webhooks = own.length ? own : webhooksOf(settings?.claudeDiscordAlerts);
  if (!g.config.enabled && g.sendTimer) {
    clearTimeout(g.sendTimer);
    g.sendTimer = null;
    g.pending = [];
  }
  scheduleBackgroundChecks(CHECK_INITIAL_MS);
}

function sameDeadline(left, right) {
  return Math.abs(Date.parse(left) - Date.parse(right)) <= RESET_JITTER_MS;
}

function isRetiredWindow(before, resetAt, now) {
  return before?.retiredReset?.until > now && sameDeadline(before.retiredReset.resetAt, resetAt);
}

// A late quota response for the retired deadline must not undo a confirmed reset in Limits.
export function codexUsageForDisplay(id, usage, now = Date.now()) {
  if (!usage?.quotas) return usage;
  const baseline = getCodexBaseline()[id];
  const quotas = { ...usage.quotas };
  for (const [key, quota] of Object.entries(quotas)) {
    const confirmed = baseline?.[key];
    if (!isRetiredWindow(confirmed, quota?.resetAt, now)) continue;
    quotas[key] = { ...quota, used: confirmed.used, remaining: 100 - confirmed.used, resetAt: confirmed.resetAt };
  }
  return { ...usage, quotas };
}

function nextSnapshot(prev, usage, now) {
  const next = snapshotFromUsage(usage, { weeklyKey: "weekly", sessionKey: "session" });
  for (const [name, window] of Object.entries(next)) {
    const before = prev?.[name];
    if (isRetiredWindow(before, window.resetAt, now)) {
      next[name] = before;
      continue;
    }
    const windowSeconds = usage.quotas[name]?.windowSeconds;
    next[name] = {
      ...carryDeadline(before, window),
      long: isLongWindow({ name, windowSeconds, resetAt: window.resetAt }, before, now),
      ...(windowSeconds > 0 ? { windowSeconds } : {}),
    };
    if (before?.retiredReset?.until > now) next[name].retiredReset = before.retiredReset;
    // Codex can alternate between the two windows while a reset propagates.
    if (before?.pendingReset && now - before.pendingReset.at <= CONFIRM_MAX_MS
      && sameDeadline(before.resetAt, window.resetAt)) {
      next[name].pendingReset = before.pendingReset;
    }
  }
  const credits = usage.resetCredits;
  if (!credits || credits.unknown) {
    if (prev?.tokens) next.tokens = prev.tokens;
  } else {
    const count = credits.availableCount;
    const expiries = credits.expiries || (prev?.tokens?.count === count ? prev.tokens.expiries : null);
    next.tokens = { count, ...(expiries ? { expiries } : {}) };
  }
  next.readAt = now;
  return next;
}

function sameSnapshot(left, right) {
  const before = codexWindows(left);
  const after = codexWindows(right);
  const names = Object.keys(after);
  if (Object.keys(before).length !== names.length) return false;
  if (JSON.stringify(left.tokens) !== JSON.stringify(right.tokens)) return false;
  return names.every((name) => before[name] && sameReading(before[name], after[name])
    && before[name].long === after[name].long && before[name].pendingReset === after[name].pendingReset);
}

// Codex only reports a count. A drop is "used" unless the known expiry dates
// explain it; without dates it needs a usage drop as proof.
function tokenChange(prev, next, now) {
  if (!prev.tokens || !next.tokens) return null;
  const before = prev.tokens.count;
  const left = next.tokens.count;
  const expiresAt = next.tokens.expiries?.at(-1) || null;
  if (left > before) return { type: "reset_token_received", token: { ...TOKEN, left, prevLeft: before, expiresAt } };
  if (left >= before) return null;
  const known = prev.tokens.expiries;
  const expired = (known || []).filter((at) => Date.parse(at) <= now + RESET_TOLERANCE_MS).length;
  if (before - left <= expired) return null;
  if (!known && !anyDrop(codexWindows(prev), codexWindows(next))) return null;
  return { type: "reset_token_used", token: { ...TOKEN, left, prevLeft: before, expiresAt } };
}

// Keep the confirmed values until a second independent read shows the same drop.
// An idle window's deadline may slide forward by the time between reads.
function confirmEarlyReset(event, prev, next, now) {
  if (!event.type.endsWith("_early")) return true;
  const key = event.windowName;
  const before = prev[key];
  const current = next[key];
  const pending = before.pendingReset;
  const age = now - pending?.at;
  const shift = Date.parse(current.resetAt) - Date.parse(pending?.resetAt);
  const matches = pending?.type === event.type && age >= 0 && age <= CONFIRM_MAX_MS
    && shift >= -RESET_JITTER_MS && shift <= age + RESET_JITTER_MS;
  if (!matches || age < CONFIRM_MIN_MS) {
    const pendingReset = matches ? pending : { at: now, type: event.type, resetAt: current.resetAt };
    next[key] = { ...before, pendingReset };
    return false;
  }
  current.retiredReset = { resetAt: before.resetAt, until: now + CONFIRM_MAX_MS };
  event.notify = resetNotification({
    provider: "Codex", accountName: event.accountName, name: key, long: current.long, previous: before, current,
  });
  return true;
}

// Called for fresh readings only, never on an error read. Resolves once the
// detected events are stored.
export function observeCodexUsage({ id, name, usage } = {}) {
  if (!id || !usage?.quotas) return Promise.resolve([]);
  const g = state();
  const accounts = getCodexBaseline();
  const now = Date.now();
  const prev = accounts[id] || null;
  const next = nextSnapshot(prev, usage, now);
  const account = { provider: "codex", connectionId: id, accountName: String(name || id) };
  const before = codexWindows(prev);
  const events = detectWindowEvents(before, codexWindows(next), { account, now })
    .filter((event) => confirmEarlyReset(event, prev, next, now));
  for (const key of Object.keys(before)) {
    if (!next[key] && Date.parse(before[key].resetAt) > now) next[key] = prev[key];
  }
  if (!prev || !sameSnapshot(prev, next) || now - (prev.readAt || 0) >= READ_AT_SAVE_MS) {
    accounts[id] = next;
    scheduleBaselineSave(g, BASELINE_FILE, TAG);
  }
  if (!prev) return Promise.resolve([]);

  const change = tokenChange(prev, next, now);
  if (change) {
    const weekly = next.weekly || next.session;
    events.push(tokenEvent(change.type, account, change.token, now, weekly?.resetAt));
  }
  if (!events.length) return Promise.resolve([]);

  return recordEvents(events, TAG).then((fresh) => {
    queueNotifications(fresh.map((event) => event.notify).filter(Boolean));
    return fresh;
  });
}

function queueNotifications(events) {
  const g = state();
  if (!events.length || !g.config.enabled || !g.webhooks.length) return;
  g.pending.push(...events);
  if (g.sendTimer) return;
  g.sendTimer = setTimeout(() => {
    flushCodexAlerts().catch((error) => {
      console.warn(`[${TAG}] send failed: ${error.message}`);
    });
  }, BATCH_MS);
  g.sendTimer.unref?.();
}

export async function flushCodexAlerts() {
  const g = state();
  if (g.sendTimer) clearTimeout(g.sendTimer);
  g.sendTimer = null;
  const events = g.pending.splice(0, g.pending.length);
  if (!g.config.enabled || !g.webhooks.length || !events.length) return;
  const payloads = [];
  for (let index = 0; index < events.length; index += PAYLOAD_EVENTS) {
    payloads.push(buildDiscordPayload({
      content: g.config.content,
      roleIds: g.config.roleIds,
      events: events.slice(index, index + PAYLOAD_EVENTS),
    }));
  }
  await sendAlerts(g.webhooks, payloads, TAG);
}

export async function sendCodexDiscordTest(settings, webhooks) {
  if (!webhooks?.length) {
    const error = new Error("No Discord webhook configured");
    error.status = 400;
    throw error;
  }
  const payload = buildDiscordPayload({
    content: settings?.content || DEFAULT_CODEX_DISCORD_CONTENT,
    roleIds: settings?.roleIds,
    events: [sampleResetEvent({ provider: "Codex", windowLabel: "Weekly" })],
  });
  return deliverToWebhooks(webhooks, [payload]);
}

function installObserver() {
  const failed = (error) => console.warn(`[${TAG}] observe failed: ${error.message}`);
  globalThis.__codexUsageObserver = (info) => {
    try {
      observeCodexUsage(info).catch(failed);
    } catch (error) {
      failed(error);
    }
  };
}

installObserver();
