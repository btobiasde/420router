// Pure, provider-agnostic quota reset detection and Discord payload building. No I/O.

export const DEFAULT_CODEX_DISCORD_CONTENT = "Codex limits just reset early.\n{summary}";

// Clock jitter tolerance when comparing the old resetAt against "now".
export const RESET_TOLERANCE_MS = 10 * 60 * 1000;
// A reset must move the deadline forward by at least this much.
export const RESET_MIN_SHIFT_MS = 60 * 60 * 1000;
// A drop counts as a reset at 20 points or more, or down to near zero.
export const RESET_MIN_DROP = 20;
export const RESET_NEAR_ZERO = 5;
// A 5h session window only counts as reset when it was still clearly running.
export const SESSION_MIN_REMAINING_MS = 30 * 60 * 1000;
export const RESET_ALERT_COLOR = 0x34e3a0;

const MAX_CONTENT = 1500;
const MAX_ROLES = 10;
const WEBHOOK_RE = /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/;
const ROLE_RE = /^\d{17,20}$/;
const MASK = "…";
const BERLIN = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function fail(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

export function parseRoleIds(...sources) {
  const ids = [];
  for (const source of sources) {
    const parts = Array.isArray(source) ? source : String(source || "").split(/[\s,;]+/);
    for (const part of parts) {
      const id = String(part).trim();
      if (!id) continue;
      if (!ROLE_RE.test(id)) throw fail("Role IDs must be numeric Discord role IDs");
      if (!ids.includes(id)) ids.push(id);
      if (ids.length > MAX_ROLES) throw fail("At most 10 roles can be pinged");
    }
  }
  return ids;
}

export function isMaskedWebhook(value) {
  return typeof value === "string" && value.includes(MASK);
}

export function maskWebhookUrl(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  if (isMaskedWebhook(text)) return text;
  const origin = /^(https:\/\/(?:discord\.com|discordapp\.com))\/api\/webhooks\//.exec(text);
  return origin ? `${origin[1]}/api/webhooks/${MASK}` : MASK;
}

// An empty own webhook means "use the other provider's webhook".
export function resolveWebhookUrl(primary, fallback) {
  const own = typeof primary === "string" ? primary.trim() : "";
  if (own) return own;
  return typeof fallback === "string" ? fallback.trim() : "";
}

function clampContent(value, fallback) {
  const text = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  if (!text) return fallback;
  return text.slice(0, MAX_CONTENT);
}

export function sanitizeDiscordAlertSettings(input, { defaultContent, requireWebhook = true } = {}) {
  const src = input && typeof input === "object" ? input : {};
  const enabled = src.enabled === true;
  const webhookUrl = typeof src.webhookUrl === "string" ? src.webhookUrl.trim() : "";
  if (webhookUrl && !WEBHOOK_RE.test(webhookUrl)) {
    throw fail("Discord webhook URL must be https://discord.com/api/webhooks/…");
  }
  if (enabled && requireWebhook && !webhookUrl) {
    throw fail("Discord webhook URL is required when alerts are enabled");
  }
  return {
    enabled,
    webhookUrl,
    roleIds: parseRoleIds(src.roleIds).join(", "),
    content: clampContent(src.content, defaultContent),
  };
}

function windowKind(name, weeklyKey, sessionKey) {
  if (name === weeklyKey || name.endsWith(`_${weeklyKey}`)) return "weekly";
  if (name === sessionKey || name.endsWith(`_${sessionKey}`)) return "session";
  return null;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function snapshotFromUsage(usage, { weeklyKey = "weekly", sessionKey = "session" } = {}) {
  const snapshot = {};
  for (const [name, quota] of Object.entries(usage?.quotas || {})) {
    const kind = windowKind(name, weeklyKey, sessionKey);
    if (!kind) continue;
    const used = finiteNumber(quota?.used);
    const resetAt = typeof quota?.resetAt === "string" && quota.resetAt ? quota.resetAt : null;
    if (used === null && !resetAt) continue;
    snapshot[name] = { kind, used, resetAt };
  }
  return snapshot;
}

function dropped(prevUsed, nextUsed) {
  if (typeof prevUsed !== "number" || typeof nextUsed !== "number") return false;
  return nextUsed <= prevUsed - RESET_MIN_DROP || (prevUsed >= 15 && nextUsed <= RESET_NEAR_ZERO);
}

export function isEarlyReset(previous, current, now, { minRemainingMs = RESET_TOLERANCE_MS, minShiftMs = RESET_MIN_SHIFT_MS } = {}) {
  const prevReset = Date.parse(previous?.resetAt);
  const nextReset = Date.parse(current?.resetAt);
  if (!Number.isFinite(prevReset) || !Number.isFinite(nextReset)) return false;
  if (prevReset - now <= minRemainingMs) return false;
  if (nextReset <= prevReset + minShiftMs) return false;
  return dropped(previous?.used, current?.used);
}

// A 5h window resets all the time; only an early reset counts: the old deadline
// was still well in the future and usage fell to zero.
export function isEarlySessionReset(previous, current, now) {
  const prevReset = Date.parse(previous?.resetAt);
  const nextReset = Date.parse(current?.resetAt);
  if (!Number.isFinite(prevReset) || !Number.isFinite(nextReset)) return false;
  if (prevReset - now <= SESSION_MIN_REMAINING_MS) return false;
  if (nextReset <= prevReset) return false;
  const prevUsed = previous?.used;
  const nextUsed = current?.used;
  if (typeof prevUsed !== "number" || typeof nextUsed !== "number") return false;
  return prevUsed > RESET_NEAR_ZERO && nextUsed <= RESET_NEAR_ZERO;
}

export function detectResetEvents(previous, usage, now = Date.now(), {
  accountName = "Account",
  provider = "Codex",
  weeklyKey = "weekly",
  sessionKey = "session",
} = {}) {
  if (!previous) return [];
  const current = snapshotFromUsage(usage, { weeklyKey, sessionKey });
  const events = [];
  for (const [name, window] of Object.entries(current)) {
    const before = previous[name];
    if (!before) continue;
    if (window.kind === "weekly" && isEarlyReset(before, window, now)) {
      events.push(resetEvent({ provider, accountName, windowLabel: windowLabel(name, "weekly"), previous: before, current: window }));
    } else if (window.kind === "session" && isEarlySessionReset(before, window, now)) {
      events.push(resetEvent({ provider, accountName, windowLabel: windowLabel(name, "session"), previous: before, current: window }));
    }
  }
  return events;
}

function windowLabel(name, kind) {
  const base = kind === "weekly" ? "Weekly" : "Session";
  const prefix = name.replace(new RegExp(`_?${kind}$`), "");
  if (!prefix) return base;
  return `${prefix.charAt(0).toUpperCase()}${prefix.slice(1)} ${base}`;
}

function pct(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "unknown";
  return `${Math.round(value)}%`;
}

function when(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "unknown";
  return BERLIN.format(new Date(ms));
}

function resetEvent({ provider, accountName, windowLabel: label, previous, current }) {
  const name = String(accountName || "Account");
  const usageText = `${pct(previous?.used)} → ${pct(current?.used)}`;
  const resetText = `${when(previous?.resetAt)} → ${when(current?.resetAt)}`;
  return {
    type: label.toLowerCase().includes("session") ? "session_reset" : "weekly_reset",
    provider,
    accountName: name,
    windowLabel: label,
    summaryLine: `${name}: ${label} ${usageText}`,
    title: `${provider} ${label}-Reset`,
    description: `${name} was reset before the announced time.`,
    color: RESET_ALERT_COLOR,
    fields: [
      { name: "Account", value: name },
      { name: "Window", value: label },
      { name: "Usage", value: usageText },
      { name: "Reset (Europe/Berlin)", value: resetText },
    ],
  };
}

function mentionsIn(content) {
  return [...String(content || "").matchAll(/<@&(\d{17,20})>/g)].map((match) => match[1]);
}

export function buildDiscordPayload({ content, roleIds, events }) {
  const list = Array.isArray(events) ? events : [];
  const summary = list.map((event) => event.summaryLine).filter(Boolean).join("\n");
  let text = clampContent(content, "").replaceAll("{summary}", summary).trim();
  const fromField = parseRoleIds(roleIds);
  const fromText = mentionsIn(text);
  const roles = [...fromField];
  for (const id of fromText) {
    if (!roles.includes(id)) roles.push(id);
  }
  const missing = fromField.filter((id) => !text.includes(`<@&${id}>`));
  if (missing.length) text = `${missing.map((id) => `<@&${id}>`).join(" ")} ${text}`.trim();
  return {
    content: text.slice(0, 2000),
    allowed_mentions: { parse: [], roles: roles.slice(0, MAX_ROLES) },
    embeds: list.slice(0, 10).map((event) => ({
      title: event.title,
      description: event.description,
      color: event.color,
      fields: (event.fields || []).filter((field) => field?.name && field?.value),
    })),
  };
}

export function sampleResetEvent({ provider = "Codex", windowLabel: label = "Weekly" } = {}) {
  return {
    type: "weekly_reset",
    provider,
    accountName: "Example",
    windowLabel: label,
    summaryLine: `Example: ${label} 87% → 0%`,
    title: `${provider} ${label}-Reset`,
    description: "Test message. This is what an early reset looks like.",
    color: RESET_ALERT_COLOR,
    fields: [
      { name: "Account", value: "Example" },
      { name: "Window", value: label },
      { name: "Usage", value: "87% → 0%" },
      { name: "Reset (Europe/Berlin)", value: "20.12.2026, 13:00 → 27.12.2026, 13:00" },
    ],
  };
}
