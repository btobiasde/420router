// A very light read through the cached usage function: after an hour without any
// reading, right after a weekly deadline, and every few hours for busy accounts,
// whose response headers say nothing about reset tokens.
import { getClaudeBaseline, getClaudeFullReadAt, getClaudeReadAt } from "@/shared/services/claudeDiscordAlerts.js";

const TICK_MS = 2 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000;
const TOKEN_STALE_MS = 6 * 60 * 60 * 1000;
const AFTER_DEADLINE_MS = 2 * 60 * 1000;
const STAGGER_MS = 20 * 1000;
const BACKOFF_MS = 15 * 60 * 1000;
const MAX_BACKOFF_MS = 4 * 60 * 60 * 1000;

const runner = (globalThis.__claudeUsageReader ??= { timer: null, running: false, failures: new Map() });

export function claudeReadDue({ readAt = 0, fullReadAt = readAt, weeklyResetAt, failure }, now) {
  if (failure && now < failure.retryAt) return null;
  const deadline = Date.parse(weeklyResetAt) + AFTER_DEADLINE_MS;
  if (deadline <= now && readAt < deadline) return "deadline";
  if (now - readAt >= STALE_MS) return "stale";
  return now - fullReadAt >= TOKEN_STALE_MS ? "tokens" : null;
}

// The usage cache may still hold a read from before the deadline.
async function readAccount(connection, force) {
  const [{ getUsageForProvider }, { resolveConnectionProxyConfig }, { refreshAndUpdateCredentials }] = await Promise.all([
    import("open-sse/services/usage.js"),
    import("@/lib/network/connectionProxy"),
    import("@/app/api/usage/[connectionId]/route.js"),
  ]);
  const proxy = await resolveConnectionProxyConfig(connection.providerSpecificData);
  const proxyOptions = {
    connectionProxyEnabled: proxy.connectionProxyEnabled === true,
    connectionProxyUrl: proxy.connectionProxyUrl || "",
    connectionNoProxy: proxy.connectionNoProxy || "",
    vercelRelayUrl: proxy.vercelRelayUrl || "",
    strictProxy: false,
  };
  const { connection: fresh } = await refreshAndUpdateCredentials(connection, false, proxyOptions);
  await getUsageForProvider(fresh, proxyOptions, { force });
}

export async function runClaudeUsageReader() {
  if (runner.running || globalThis.__liveSessions?.draining) return;
  runner.running = true;
  try {
    const { getProviderConnections } = await import("@/lib/localDb");
    const connections = (await getProviderConnections({ provider: "claude", isActive: true }))
      .filter((connection) => connection.authType === "oauth" && connection.accessToken);
    let reads = 0;
    for (const connection of connections) {
      const before = getClaudeReadAt(connection.id);
      const fullBefore = getClaudeFullReadAt(connection.id);
      const failure = runner.failures.get(connection.id);
      const weeklyResetAt = getClaudeBaseline()[connection.id]?.weeklyResetAt;
      const due = claudeReadDue({ readAt: before, fullReadAt: fullBefore, weeklyResetAt, failure }, Date.now());
      if (!due) continue;
      if (reads++) await new Promise((resolve) => setTimeout(resolve, STAGGER_MS).unref?.());
      try {
        await readAccount(connection, due === "deadline" || !before);
      } catch (error) {
        console.warn(`[ClaudeUsage] read failed for ${connection.id}: ${error.message}`);
      }
      if (getClaudeFullReadAt(connection.id) > fullBefore) {
        runner.failures.delete(connection.id);
        continue;
      }
      // No fresh data: rate limited, unreachable or token trouble.
      const delay = Math.min(MAX_BACKOFF_MS, failure ? failure.delay * 2 : BACKOFF_MS);
      runner.failures.set(connection.id, { delay, retryAt: Date.now() + delay });
    }
  } catch (error) {
    console.warn(`[ClaudeUsage] reader failed: ${error.message}`);
  } finally {
    runner.running = false;
  }
}

export function startClaudeUsageReader() {
  if (runner.timer) return;
  runner.timer = setInterval(() => { runClaudeUsageReader(); }, TICK_MS);
  runner.timer.unref?.();
}
