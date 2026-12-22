// Keeps the weekly usage of accounts with an owner's share up to date. Claude
// reports it with every answer; for all others, and before the first request,
// it has to be read from the usage endpoint. Reading it uses no quota.

import { getProviderConnections } from "@/lib/localDb";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { getUsageForProvider } from "open-sse/services/usage.js";
import { refreshAndUpdateCredentials } from "@/app/api/usage/[connectionId]/route.js";
import { getScheduleState, getWeeklyReading, saveWeeklyReading, weeklyFromQuotas } from "./state.js";

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const START_DELAY_MS = 2 * 1000;
const OPENS_SOON_MS = 2 * POLL_INTERVAL_MS;

const runner = (globalThis.__reserveUsagePolling ??= { timer: null, running: false });

/**
 * Read and store the weekly usage of one account.
 * @returns {Promise<{ reading: object|null, hasWeeklyLimit: boolean|null }>} null = could not be read
 */
export async function readWeeklyUsage(connection) {
  try {
    const proxy = await resolveConnectionProxyConfig(connection.providerSpecificData || {});
    const proxyOptions = {
      connectionProxyEnabled: proxy.connectionProxyEnabled === true,
      connectionProxyUrl: proxy.connectionProxyUrl || "",
      connectionNoProxy: proxy.connectionNoProxy || "",
      vercelRelayUrl: proxy.vercelRelayUrl || "",
      strictProxy: false,
    };
    const current = connection.authType === "oauth"
      ? (await refreshAndUpdateCredentials(connection, false, proxyOptions)).connection
      : connection;
    const usage = await getUsageForProvider(current, proxyOptions);
    const reading = weeklyFromQuotas(usage?.quotas);
    saveWeeklyReading(connection.id, reading);
    return { reading, hasWeeklyLimit: reading ? true : Object.keys(usage?.quotas || {}).length > 0 ? false : null };
  } catch (error) {
    saveWeeklyReading(connection.id, null);
    console.warn(`[SCHEDULE] ${connection.provider}:${connection.id.slice(0, 8)} weekly usage not readable: ${error?.message || error}`);
    return { reading: null, hasWeeklyLimit: null };
  }
}

function needsReading(connection, nowMs) {
  if (connection.usageSchedule?.enabled !== true || !connection.usageSchedule.reserve?.enabled) return false;
  const state = getScheduleState(connection, nowMs);
  if (state.reason === "exception") return false;
  if ((state.reason === "closed" || state.reason === "paused") && state.opensAtMs - nowMs > OPENS_SOON_MS) return false;
  const reading = getWeeklyReading(connection.id);
  return !reading || nowMs - reading.at >= POLL_INTERVAL_MS / 2;
}

export async function pollReserveUsage(nowMs = Date.now()) {
  if (runner.running || globalThis.__liveSessions?.draining) return;
  runner.running = true;
  try {
    for (const connection of await getProviderConnections({ isActive: true })) {
      if (needsReading(connection, nowMs)) await readWeeklyUsage(connection);
    }
  } catch (error) {
    console.warn(`[SCHEDULE] poll failed: ${error?.message || error}`);
  } finally {
    runner.running = false;
  }
}

export function startReserveUsagePolling() {
  if (runner.timer) return;
  setTimeout(() => { pollReserveUsage(); }, START_DELAY_MS).unref?.();
  runner.timer = setInterval(() => { pollReserveUsage(); }, POLL_INTERVAL_MS);
  runner.timer.unref?.();
}
