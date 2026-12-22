// Watches Claude usage: usage reads, response headers and the light reader in
// claudeUsageReader.js. Every change goes to the event log, Discord is optional.
import {
  activeGrant,
  buildDiscordPayload,
  defaultClaudeDiscordAlerts,
  detectClaudeAlertEvents,
  sampleClaudeDiscordEvent,
  sanitizeClaudeDiscordAlerts,
  snapshotFromUsage,
} from "@/shared/services/claudeDiscordAlertModel.js";
import { RESET_JITTER_MS, RESET_MIN_SHIFT_MS, dropped, webhooksOf } from "@/shared/services/resetAlertModel.js";
import { carryDeadline, detectWindowEvents, sameReading, tokenEvent, windowEvent } from "@/shared/services/limitEventModel.js";
import { attachNotifications, recordEvents } from "@/shared/services/limitEventRecorder.js";
import { READ_AT_SAVE_MS, loadBaseline, scheduleBaselineSave } from "@/shared/services/alertBaseline.js";
import { deliverToWebhooks, sendAlerts } from "@/shared/services/discordWebhooks.js";

const BATCH_MS = 2000;
const BASELINE_FILE = "claude-discord-alerts.json";
const TAG = "ClaudeDiscord";
const MIN_REMAINING_MS = 30 * 60 * 1000;
const NAME_TTL_MS = 10 * 60 * 1000;
const PAYLOAD_EVENTS = 10;

function state() {
  return globalThis.__claudeDiscordAlerts ??= {
    config: defaultClaudeDiscordAlerts(),
    accounts: null,
    saveTimer: null,
    sendTimer: null,
    pending: [],
    names: new Map(),
    readAt: new Map(),
    fullReadAt: new Map(),
  };
}

export function getClaudeBaseline() {
  return loadBaseline(state(), BASELINE_FILE);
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

function windowsOf(snapshot) {
  const windows = {};
  if (snapshot.weeklyResetAt || snapshot.weeklyUsed != null) {
    windows.weekly = { used: snapshot.weeklyUsed, resetAt: snapshot.weeklyResetAt, long: true, main: true };
  }
  if (snapshot.sessionResetAt || snapshot.sessionUsed != null) {
    windows.session = { used: snapshot.sessionUsed, resetAt: snapshot.sessionResetAt, long: false, main: true };
  }
  return windows;
}

function nextSnapshot(prev, usage, now) {
  const base = snapshotFromUsage(usage, now);
  const weekly = carryDeadline(
    { used: prev?.weeklyUsed, resetAt: prev?.weeklyResetAt },
    { used: base.weeklyUsed, resetAt: base.weeklyResetAt },
  );
  const session = usage.quotas["session (5h)"];
  const next = {
    weeklyResetAt: weekly.resetAt,
    weeklyUsed: weekly.used,
    ...(weekly.shownUsed === undefined ? {} : { shownUsed: weekly.shownUsed }),
    sessionResetAt: session ? session.resetAt || prev?.sessionResetAt || null : prev?.sessionResetAt ?? null,
    sessionUsed: session ? session.used : prev?.sessionUsed ?? null,
    grants: base.grants,
    grantInfo: {},
    readAt: now,
    fullReadAt: now,
  };
  if (usage.source === "headers") {
    next.fullReadAt = prev?.fullReadAt || 0;
    next.grants = prev?.grants || {};
    next.grantInfo = prev?.grantInfo || {};
    return next;
  }
  for (const grant of usage.resetCredits?.grants || []) {
    if (!activeGrant(grant, now)) continue;
    next.grantInfo[grant.id] = { label: grant.label || "", endsAt: grant.endsAt || null, clears: grant.clears || [] };
  }
  return next;
}

// A grant that is gone or smaller, but neither paused nor expired, was used.
function usedTokens(prev, next, usage, now) {
  if (usage.source === "headers") return [];
  const listed = new Map((usage.resetCredits?.grants || []).map((grant) => [grant.id, grant]));
  const used = [];
  // Without the grant in the response only a usage drop proves it was spent.
  const refilled = dropped(prev.weeklyUsed, next.weeklyUsed) || dropped(prev.sessionUsed, next.sessionUsed);
  for (const [id, prevLeft] of Object.entries(prev.grants || {})) {
    const left = next.grants[id] ?? 0;
    if (left >= prevLeft) continue;
    const grant = listed.get(id);
    if (!grant && !refilled) continue;
    const info = prev.grantInfo?.[id];
    const expiresAt = grant?.endsAt || info?.endsAt || null;
    if (grant?.paused || (expiresAt && Date.parse(expiresAt) <= now)) continue;
    used.push({ id, label: grant?.label || info?.label || id, left, prevLeft, clears: grant?.clears || info?.clears, expiresAt });
  }
  return used;
}

function receivedTokens(prev, next) {
  const received = [];
  for (const [id, left] of Object.entries(next.grants)) {
    const prevLeft = prev.grants?.[id];
    if (prevLeft != null && left <= prevLeft) continue;
    const info = next.grantInfo[id] || {};
    received.push({ id, label: info.label || id, left, prevLeft, clears: info.clears, expiresAt: info.endsAt });
  }
  return received;
}

function sameSnapshot(left, right) {
  const windows = (s) => [
    { used: s.weeklyUsed, shownUsed: s.shownUsed, resetAt: s.weeklyResetAt },
    { used: s.sessionUsed, resetAt: s.sessionResetAt },
  ];
  const after = windows(right);
  if (!windows(left).every((window, index) => sameReading(window, after[index]))) return false;
  return JSON.stringify(left.grants || {}) === JSON.stringify(right.grants || {});
}

// Called for fresh readings only, never on a cache hit. Resolves once the
// detected events are stored.
export function observeClaudeUsage({ id, name, usage } = {}) {
  if (!id || !usage?.quotas) return Promise.resolve([]);
  const g = state();
  if (name) g.names.set(id, { name, at: Date.now() });
  const accounts = getClaudeBaseline();
  const now = Date.now();
  const prev = accounts[id] || null;
  const next = nextSnapshot(prev, usage, now);
  const changed = !prev || !sameSnapshot(prev, next) || now - (prev.readAt || 0) >= READ_AT_SAVE_MS;
  g.readAt.set(id, now);
  if (usage.source !== "headers") g.fullReadAt.set(id, now);
  if (changed) {
    accounts[id] = next;
    scheduleBaselineSave(g, BASELINE_FILE, TAG);
  }
  if (!prev) return Promise.resolve([]);

  const account = { provider: "claude", connectionId: id, accountName: String(name || id) };
  const used = usedTokens(prev, next, usage, now);
  const events = [
    ...receivedTokens(prev, next).map((token) => tokenEvent("reset_token_received", account, token, now, next.weeklyResetAt)),
    ...used.map((token) => tokenEvent("reset_token_used", account, token, now, next.weeklyResetAt)),
    ...detectWindowEvents(windowsOf(prev), windowsOf(next), {
      account, now, minRemainingMs: MIN_REMAINING_MS, tokenUsed: used.length > 0,
    }),
  ];
  const notifications = detectClaudeAlertEvents(prev, usage, now, account.accountName);
  attachNotifications(events, notifications, (notification) => (notification.grantId
    ? tokenEvent("reset_token_received", account, {
      id: notification.grantId, label: next.grantInfo[notification.grantId]?.label, left: next.grants[notification.grantId],
    }, now, next.weeklyResetAt)
    : windowEvent("weekly_reset_early", account, "weekly", windowsOf(next).weekly, windowsOf(prev).weekly, now)));
  if (!events.length) return Promise.resolve([]);

  return recordEvents(events, TAG).then((fresh) => {
    queueNotifications(fresh.map((event) => event.notify).filter(Boolean));
    return fresh;
  });
}

async function accountName(connectionId) {
  const g = state();
  const cached = g.names.get(connectionId);
  if (cached && Date.now() - cached.at < NAME_TTL_MS) return cached.name;
  const { getProviderConnectionById } = await import("@/lib/localDb");
  const connection = await getProviderConnectionById(connectionId);
  const name = connection?.name || connection?.email || connectionId;
  g.names.set(connectionId, { name, at: Date.now() });
  return name;
}

function headerQuota(window, knownResetAt) {
  if (!window || !Number.isFinite(window.resetsAtMs)) return null;
  // A response that started before a reset must not bring the old window back.
  if (window.resetsAtMs < Date.parse(knownResetAt) - RESET_MIN_SHIFT_MS) return null;
  const resetMs = Math.round(window.resetsAtMs / RESET_JITTER_MS) * RESET_JITTER_MS;
  return { used: Math.round(window.utilization * 100) / 100, resetAt: new Date(resetMs).toISOString() };
}

function mayBeRedeemedToken(known, weekly, session, now = Date.now()) {
  if (!Object.values(known.grants || {}).some((left) => left > 0)) return false;
  const refilled = (used, resetAt, next) => Date.parse(resetAt) - now > MIN_REMAINING_MS && dropped(used, next?.used);
  return refilled(known.weeklyUsed, known.weeklyResetAt, weekly) || refilled(known.sessionUsed, known.sessionResetAt, session);
}

export async function observeClaudeHeaders(connectionId, windows) {
  const known = getClaudeBaseline()[connectionId];
  // The first reading has to be a full one, headers know nothing about tokens.
  if (!known) return [];
  const quotas = {};
  const weekly = headerQuota(windows?.weekly, known.weeklyResetAt);
  const session = headerQuota(windows?.session, known.sessionResetAt);
  if (!weekly) return [];
  if (mayBeRedeemedToken(known, weekly, session)) {
    // Only the grant block can tell a redeemed token from an early reset.
    state().readAt.set(connectionId, 0);
    return [];
  }
  quotas["weekly (7d)"] = weekly;
  if (session) quotas["session (5h)"] = session;
  const name = await accountName(connectionId);
  return observeClaudeUsage({ id: connectionId, name, usage: { quotas, source: "headers" } });
}

export function getClaudeReadAt(connectionId) {
  return state().readAt.get(connectionId) ?? getClaudeBaseline()[connectionId]?.readAt ?? 0;
}

// Last reading from the usage endpoint, the only source for reset tokens.
export function getClaudeFullReadAt(connectionId) {
  return state().fullReadAt.get(connectionId) ?? getClaudeBaseline()[connectionId]?.fullReadAt ?? 0;
}

function queueNotifications(events) {
  const g = state();
  if (!events.length || !g.config.enabled || !webhooksOf(g.config).length) return;
  g.pending.push(...events);
  if (g.sendTimer) return;
  g.sendTimer = setTimeout(() => {
    flushClaudeAlerts().catch((error) => {
      console.warn(`[${TAG}] send failed: ${error.message}`);
    });
  }, BATCH_MS);
  g.sendTimer.unref?.();
}

export async function flushClaudeAlerts() {
  const g = state();
  if (g.sendTimer) clearTimeout(g.sendTimer);
  g.sendTimer = null;
  const events = g.pending.splice(0, g.pending.length);
  const webhooks = webhooksOf(g.config);
  if (!g.config.enabled || !webhooks.length || !events.length) return;
  const payloads = [];
  for (let index = 0; index < events.length; index += PAYLOAD_EVENTS) {
    payloads.push(buildDiscordPayload({
      content: g.config.content,
      roleIds: g.config.roleIds,
      events: events.slice(index, index + PAYLOAD_EVENTS),
    }));
  }
  await sendAlerts(webhooks, payloads, TAG);
}

export function sendClaudeDiscordTest(settings, webhooks) {
  const payload = buildDiscordPayload({
    content: settings.content,
    roleIds: settings.roleIds,
    events: [sampleClaudeDiscordEvent()],
  });
  return deliverToWebhooks(webhooks, [payload]);
}

function installObservers() {
  const failed = (error) => console.warn(`[${TAG}] observe failed: ${error.message}`);
  globalThis.__claudeUsageObserver = (info) => {
    try {
      observeClaudeUsage(info).catch(failed);
    } catch (error) {
      failed(error);
    }
  };
  globalThis.__claudeHeaderObserver = (connectionId, windows) => {
    observeClaudeHeaders(connectionId, windows).catch(failed);
  };
}

installObservers();

export { sanitizeClaudeDiscordAlerts };
