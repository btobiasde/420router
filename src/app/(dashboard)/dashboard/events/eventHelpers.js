import { formatDateTime } from "@/shared/utils/format";

export const EVENT_STYLE = {
  weekly_reset: { icon: "restart_alt", tone: "text-highlight" },
  weekly_reset_early: { icon: "bolt", tone: "text-highlight" },
  session_reset_early: { icon: "timer", tone: "text-icon" },
  reset_token_received: { icon: "redeem", tone: "text-highlight" },
  reset_token_used: { icon: "check_circle", tone: "text-icon" },
  weekly_limit_reached: { icon: "block", tone: "text-warning" },
  free_model_added: { icon: "redeem", tone: "text-highlight" },
  free_model_ended: { icon: "sell", tone: "text-warning" },
};

export const PROVIDER_LABEL = { claude: "Claude", codex: "Codex", openrouter: "OpenRouter", opencode: "OpenCode Zen", "opencode-go": "OpenCode Go" };

const DAY_MS = 24 * 60 * 60 * 1000;

export function formatRelative(value, now = Date.now()) {
  const diff = Date.parse(value) - now;
  if (!Number.isFinite(diff)) return "";
  const minutes = Math.round(Math.abs(diff) / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const span = days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes % 60} m` : `${minutes} m`;
  return diff >= 0 ? `in ${span}` : `${span} ago`;
}

export function dayLabel(value, now = Date.now()) {
  const date = new Date(value);
  const key = date.toDateString();
  if (key === new Date(now).toDateString()) return "Today";
  if (key === new Date(now - DAY_MS).toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

export function eventFacts(event) {
  const detail = event.detail || {};
  const percent = (value) => (typeof value === "number" ? `${Math.round(value)}%` : "?");
  const facts = [];
  if (event.type.startsWith("free_model")) return facts;
  if (event.type.startsWith("reset_token")) {
    if (typeof detail.left === "number") facts.push(`${detail.left} left`);
    if (detail.expiresAt) facts.push(`Expires ${formatDateTime(detail.expiresAt)}`);
    return facts;
  }
  if (typeof detail.usedBefore === "number" || typeof detail.usedAfter === "number") {
    facts.push(`Usage ${percent(detail.usedBefore)} to ${percent(detail.usedAfter)}`);
  }
  if (detail.newResetAt) facts.push(`Next reset ${formatDateTime(detail.newResetAt)}`);
  return facts;
}
