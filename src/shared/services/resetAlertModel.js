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
// resetAt differs by fractions of a second between readings.
export const RESET_JITTER_MS = 60 * 1000;
export const MAX_WEBHOOKS = 10;
export const LEGACY_WEBHOOK_ID = "default";
export const RESET_ALERT_COLOR = 0x34e3a0;

const MAX_CONTENT = 1500;
const MAX_ROLES = 10;
const WEBHOOK_RE = /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/;
const ROLE_RE = /^\d{17,20}$/;
const WEBHOOK_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_WEBHOOK_NAME = 60;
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

export function isValidWebhookUrl(value) {
  return typeof value === "string" && WEBHOOK_RE.test(value.trim());
}

function webhookTarget(url) {
  return url.replace("//discordapp.com/", "//discord.com/").replace(/\/$/, "");
}

// Settings written before several webhooks existed only carry webhookUrl.
export function webhooksOf(settings) {
  if (Array.isArray(settings?.webhooks)) return settings.webhooks.filter((hook) => hook?.url);
  const url = typeof settings?.webhookUrl === "string" ? settings.webhookUrl.trim() : "";
  return url ? [{ id: LEGACY_WEBHOOK_ID, name: "Webhook 1", url }] : [];
}

export function sanitizeWebhooks(list) {
  if (list.length > MAX_WEBHOOKS) throw fail(`At most ${MAX_WEBHOOKS} webhooks are allowed`);
  const ids = new Set();
  const targets = new Set();
  return list.map((hook, index) => {
    const name = String(hook?.name || "").trim().slice(0, MAX_WEBHOOK_NAME) || `Webhook ${index + 1}`;
    if (name.includes("/api/webhooks/")) throw fail("A webhook name must not contain a webhook URL");
    const url = typeof hook?.url === "string" ? hook.url.trim() : "";
    if (!WEBHOOK_RE.test(url)) throw fail(`${name}: Discord webhook URL must be https://discord.com/api/webhooks/…`);
    if (targets.has(webhookTarget(url))) throw fail(`${name}: this webhook URL is already in the list`);
    targets.add(webhookTarget(url));
    let id = WEBHOOK_ID_RE.test(hook?.id || "") ? hook.id : `wh-${index + 1}`;
    while (ids.has(id)) id = `${id.slice(0, 36)}-x`;
    ids.add(id);
    return { id, name, url };
  });
}

export function maskAlertSettings(settings) {
  return {
    ...settings,
    webhookUrl: maskWebhookUrl(settings?.webhookUrl),
    webhooks: webhooksOf(settings).map((hook) => ({ ...hook, url: maskWebhookUrl(hook.url) })),
  };
}

// A masked URL coming back from the client stands for the stored one with the same id.
export function restoreMaskedWebhooks(input, stored) {
  const saved = webhooksOf(stored);
  if (!Array.isArray(input?.webhooks)) {
    if (!isMaskedWebhook(input?.webhookUrl)) return input;
    return { ...input, webhookUrl: stored?.webhookUrl || "", webhooks: saved };
  }
  const webhooks = input.webhooks.map((hook) => {
    if (!isMaskedWebhook(hook?.url)) return hook;
    const match = saved.find((entry) => entry.id === hook.id);
    if (!match) throw fail("A saved webhook no longer exists. Enter its full URL again.");
    return { ...hook, url: match.url };
  });
  return { ...input, webhooks };
}

function clampContent(value, fallback) {
  const text = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  if (!text) return fallback;
  return text.slice(0, MAX_CONTENT);
}

export function sanitizeDiscordAlertSettings(input, { defaultContent, requireWebhook = true } = {}) {
  const src = input && typeof input === "object" ? input : {};
  const enabled = src.enabled === true;
  const webhooks = sanitizeWebhooks(webhooksOf(src));
  // The first URL is kept under the old key so a rollback still sends.
  const webhookUrl = webhooks[0]?.url || "";
  if (enabled && requireWebhook && !webhookUrl) {
    throw fail("Discord webhook URL is required when alerts are enabled");
  }
  return {
    enabled,
    webhookUrl,
    webhooks,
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

export function dropped(prevUsed, nextUsed) {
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
  if (nextReset <= prevReset + RESET_JITTER_MS) return false;
  const prevUsed = previous?.used;
  const nextUsed = current?.used;
  if (typeof prevUsed !== "number" || typeof nextUsed !== "number") return false;
  return prevUsed > RESET_NEAR_ZERO && nextUsed <= RESET_NEAR_ZERO;
}

const LONG_WINDOW_MS = 6 * 60 * 60 * 1000;

// A weekly Codex limit can be the primary window, even under the session key.
export function isLongWindow({ name, windowSeconds, resetAt }, previous, now) {
  if (windowSeconds > 0) return windowSeconds * 1000 > LONG_WINDOW_MS;
  if (/weekly/.test(name) || previous?.long) return true;
  return Date.parse(resetAt) - now > LONG_WINDOW_MS;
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
    const long = isLongWindow({ name, windowSeconds: usage.quotas[name].windowSeconds, resetAt: window.resetAt }, before, now);
    if (long ? isEarlyReset(before, window, now) : isEarlySessionReset(before, window, now)) {
      events.push(resetNotification({ provider, accountName, name, long, previous: before, current: window }));
    }
  }
  return events;
}

export function resetNotification({ provider, accountName, name, long, previous, current }) {
  const label = windowLabel(name, long ? "weekly" : "session");
  return { ...resetEvent({ provider, accountName, windowLabel: label, previous, current }), windowName: name };
}

export function windowLabel(name, kind) {
  const base = kind === "weekly" ? "Weekly" : "Session";
  const prefix = name.replace(/_?(weekly|session)$/, "");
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
