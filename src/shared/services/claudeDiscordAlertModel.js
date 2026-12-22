// Pure Claude reset detection and Discord payload building. No I/O.
// The provider-agnostic rules live in resetAlertModel.js; this file keeps the
// Claude-specific parts: weekly key, reset grants and the Claude wording.
import {
  buildDiscordPayload,
  isEarlyReset,
  parseRoleIds,
  sanitizeDiscordAlertSettings,
  snapshotFromUsage as snapshotWindows,
} from "@/shared/services/resetAlertModel.js";

export const DEFAULT_CLAUDE_DISCORD_CONTENT = "Claude limits just reset.\n{summary}";

const WEEKLY_KEY = "weekly (7d)";
const SESSION_KEY = "session (5h)";
const CLAUDE_MIN_REMAINING_MS = 30 * 60 * 1000;

const CLEARS_NAMES = {
  five_hour: "Session",
  seven_day: "Weekly (all models)",
  seven_day_overage_included: "Weekly inkl. Overage",
  seven_day_opus: "Opus Weekly",
  seven_day_sonnet: "Sonnet Weekly",
};

export function defaultClaudeDiscordAlerts() {
  return {
    enabled: false,
    webhookUrl: "",
    webhooks: [],
    roleIds: "",
    content: DEFAULT_CLAUDE_DISCORD_CONTENT,
  };
}

export function sanitizeClaudeDiscordAlerts(input) {
  return sanitizeDiscordAlertSettings(input, { defaultContent: DEFAULT_CLAUDE_DISCORD_CONTENT });
}

export { parseRoleIds };

export function snapshotFromUsage(usage, now = Date.now()) {
  const windows = snapshotWindows(usage, { weeklyKey: WEEKLY_KEY, sessionKey: SESSION_KEY });
  const weekly = windows[WEEKLY_KEY] || {};
  const grants = {};
  for (const grant of usage?.resetCredits?.grants || []) {
    if (!activeGrant(grant, now)) continue;
    grants[grant.id] = Number(grant.resetsLeft);
  }
  return {
    weeklyResetAt: weekly.resetAt ?? null,
    weeklyUsed: weekly.used ?? null,
    grants,
  };
}

export function activeGrant(grant, now) {
  if (!grant?.id || grant.paused) return false;
  if (!(Number(grant.resetsLeft) > 0)) return false;
  if (grant.endsAt && Date.parse(grant.endsAt) <= now) return false;
  if (grant.startsAt && Date.parse(grant.startsAt) > now) return false;
  return true;
}

function isEarlyWeeklyReset(previous, current, now) {
  return isEarlyReset(
    { used: previous?.weeklyUsed, resetAt: previous?.weeklyResetAt },
    { used: current?.weeklyUsed, resetAt: current?.weeklyResetAt },
    now,
    // Claude keeps its 30 minute lead window; only the weekly key is observed.
    { minRemainingMs: CLAUDE_MIN_REMAINING_MS },
  );
}

function grantWasConsumed(previous, current) {
  for (const [id, prevLeft] of Object.entries(previous?.grants || {})) {
    const nextLeft = current.grants[id] ?? 0;
    if (nextLeft < prevLeft) return true;
  }
  return false;
}

export function detectClaudeAlertEvents(previous, usage, now = Date.now(), accountName = "Claude") {
  if (!previous) return [];
  const current = snapshotFromUsage(usage, now);
  const name = String(accountName || "Claude");
  const events = [];
  const byId = new Map((usage?.resetCredits?.grants || []).filter((grant) => grant?.id).map((grant) => [grant.id, grant]));

  for (const [id, nextLeft] of Object.entries(current.grants)) {
    const prevLeft = previous.grants?.[id];
    if (prevLeft == null) events.push({ ...tokenEvent(byId.get(id), nextLeft, name), grantId: id });
    else if (nextLeft > prevLeft) events.push({ ...tokenEvent(byId.get(id), nextLeft, name, prevLeft), grantId: id });
  }

  // A reading without a grant block (response headers) says nothing about tokens.
  const consumed = usage?.source !== "headers" && grantWasConsumed(previous, current);
  if (!consumed && isEarlyWeeklyReset(previous, current, now)) {
    events.push({ ...weeklyEvent(previous, current, name), windowName: "weekly" });
  }
  return events;
}

function pct(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "unknown";
  return `${Math.round(value)}%`;
}

function when(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "unknown";
  return new Date(ms).toISOString().replace(".000Z", "Z").replace("T", " ").replace(/Z$/, " UTC");
}

function clearsLabel(clears) {
  const names = [...new Set((clears || []).map((key) => CLEARS_NAMES[key] || key))];
  return names.length ? names.join(" + ") : "Limits";
}

function tokenEvent(grant, nextLeft, name, prevLeft) {
  const label = grant?.label || grant?.id || "Reset-Token";
  const change = prevLeft == null ? `${nextLeft} left` : `${prevLeft} → ${nextLeft} left`;
  const summary = `Reset-Token ${label} (${change})`;
  const fields = [
    { name: "Account", value: name },
    { name: "Token", value: String(label) },
    { name: "Left", value: change },
    { name: "Resets", value: clearsLabel(grant?.clears) },
  ];
  if (grant?.endsAt) fields.push({ name: "Expires", value: when(grant.endsAt) });
  if (grant && grant.usableNow !== true) fields.push({ name: "Note", value: "Usable once the limit is reached." });
  return {
    type: "reset_token",
    accountName: name,
    summaryLine: `${name}: ${summary}`,
    title: "Claude Reset-Token",
    description: `${name} received a reset token.`,
    color: 0x10b981,
    fields,
  };
}

function weeklyEvent(previous, current, name) {
  const usage = `${pct(previous.weeklyUsed)} → ${pct(current.weeklyUsed)}`;
  const reset = `${when(previous.weeklyResetAt)} → ${when(current.weeklyResetAt)}`;
  return {
    type: "weekly_reset",
    accountName: name,
    summaryLine: `${name}: Weekly ${usage}`,
    title: "Claude Weekly-Reset",
    description: `${name} was reset before the announced time.`,
    color: 0x3b82f6,
    fields: [
      { name: "Account", value: name },
      { name: "Weekly", value: usage },
      { name: "Reset", value: reset },
    ],
  };
}

export { buildDiscordPayload };

export function sampleClaudeDiscordEvent() {
  return {
    type: "weekly_reset",
    accountName: "Example",
    summaryLine: "Example: Weekly 80% → 0%",
    title: "Claude Weekly-Reset",
    description: "Test message. This is what an early weekly reset looks like.",
    color: 0x3b82f6,
    fields: [
      { name: "Account", value: "Example" },
      { name: "Weekly", value: "80% → 0%" },
      { name: "Reset", value: "earlier than announced" },
    ],
  };
}
