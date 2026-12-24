export const REWRITE_CAUSE_TEXT = {
  new: "First request of a conversation",
  growth: "Large new content, earlier turns were read from the cache",
  expired: "Cache expired (pause longer than the cache lives)",
  head: "Tools or system prompt changed",
  edit: "Client changed an earlier message",
  account: "Served by another account",
  settings: "Thinking, effort or tool choice changed",
  provider: "Prefix unchanged, provider wrote again",
  unknown: "No earlier request to compare",
};

const REWRITE_CAUSE_SHORT = {
  new: "first request",
  growth: "large new content",
  expired: "cache expired",
  head: "tools or system changed",
  edit: "client edit",
  account: "other account",
  settings: "settings changed",
  provider: "provider",
  unknown: "unknown",
};

export function rewriteCauseText(cause) {
  if (!cause) return "";
  return REWRITE_CAUSE_TEXT[cause] || String(cause);
}

export function summarizeRewriteCauses(causes) {
  if (!causes || typeof causes !== "object") return "";
  return Object.entries(causes)
    .filter(([, count]) => Number(count) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([cause, count]) => `${count} ${REWRITE_CAUSE_SHORT[cause] || cause}`)
    .join(", ");
}
