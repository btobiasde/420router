// Current weekly usage and reset tokens per account, from the readings the
// router already holds. Never calls upstream.
import { getProviderConnections } from "@/lib/localDb";
import { getClaudeBaseline } from "@/shared/services/claudeDiscordAlerts.js";
import { codexWindows, getCodexBaseline } from "@/shared/services/codexDiscordAlerts.js";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

function claudeStatus(entry, now) {
  const tokens = Object.entries(entry?.grants || {})
    .map(([id, left]) => ({ label: entry.grantInfo?.[id]?.label || id, left, expiresAt: entry.grantInfo?.[id]?.endsAt || null }))
    .filter((token) => !token.expiresAt || Date.parse(token.expiresAt) > now);
  return { used: entry?.shownUsed ?? entry?.weeklyUsed ?? null, resetAt: entry?.weeklyResetAt || null, tokens };
}

function codexStatus(entry, now) {
  const windows = codexWindows(entry);
  const weekly = [windows.weekly, windows.session].find((window) => window?.long);
  const count = entry?.tokens?.count || 0;
  const expiresAt = entry?.tokens?.expiries?.find((at) => Date.parse(at) > now) || null;
  return {
    used: weekly?.shownUsed ?? weekly?.used ?? null,
    resetAt: weekly?.resetAt || null,
    tokens: count > 0 ? [{ label: "Rate limit reset", left: count, expiresAt }] : [],
  };
}

export async function getLimitAccounts(now = Date.now()) {
  const sources = [
    { provider: "claude", baseline: getClaudeBaseline(), status: claudeStatus },
    { provider: "codex", baseline: getCodexBaseline(), status: codexStatus },
  ];
  const lists = await Promise.all(sources.map(async ({ provider, baseline, status }) => {
    const connections = await getProviderConnections({ provider, isActive: true });
    return connections.filter((c) => c.authType === "oauth").map((c) => {
      const { used, resetAt, tokens } = status(baseline[c.id], now);
      return {
        connectionId: c.id,
        provider,
        name: c.name || c.email || c.id.slice(0, 8),
        weeklyUsed: used,
        weeklyResetAt: resetAt,
        tokens,
        readAt: iso(baseline[c.id]?.readAt),
      };
    });
  }));
  return lists.flat();
}
