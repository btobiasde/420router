// Ensure proxyFetch is loaded to patch globalThis.fetch
import "open-sse/index.js";

import { NextResponse } from "next/server";
import { getProviderConnections } from "@/lib/localDb";
import { getUsageForProvider } from "open-sse/services/usage.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { refreshAndUpdateCredentials } from "@/app/api/usage/[connectionId]/route.js";
import { getCodexBaseline } from "@/shared/services/codexDiscordAlerts.js";
import { codexLimits } from "@/lib/insights/codexLimits.js";
import { evaluateUsageCapState, getLiveClaudeUtilization, mergeClaudeUsage, normalizeUsageCaps } from "open-sse/services/usageCaps.js";

export const dynamic = "force-dynamic";

// Claude plan limits for every active Claude OAuth account, in the layout
// claude.ai uses (session, weekly all models, weekly per model) plus the
// limit-reset grants. Reads go through getClaudeUsage, which caches per token
// for 5 minutes and backs off on 429, so opening this page does not hammer
// Anthropic. Only display data leaves this route - never tokens.

async function proxyOptionsFor(connection) {
  const cfg = await resolveConnectionProxyConfig(connection.providerSpecificData);
  return {
    connectionProxyEnabled: cfg.connectionProxyEnabled === true,
    connectionProxyUrl: cfg.connectionProxyUrl || "",
    connectionNoProxy: cfg.connectionNoProxy || "",
    vercelRelayUrl: cfg.vercelRelayUrl || "",
    strictProxy: false,
  };
}

async function readAccount(connection, force) {
  const usageCaps = normalizeUsageCaps(connection.providerSpecificData?.usageCaps);
  const base = { id: connection.id, name: connection.name || connection.email || connection.id.slice(0, 8), priority: connection.priority ?? null, usageCaps };
  try {
    const proxyOptions = await proxyOptionsFor(connection);
    const { connection: fresh } = await refreshAndUpdateCredentials(connection, false, proxyOptions);
    const usage = await getUsageForProvider(fresh, proxyOptions, { force });
    const capUsage = mergeClaudeUsage(getLiveClaudeUtilization(connection.id), usage?.quotas);
    const usageCapState = evaluateUsageCapState(usageCaps, capUsage, Date.now());
    if (usage?.message && !usage?.limits?.length) return { ...base, usageCapState, message: usage.message, limits: [], resetCredits: null };
    return {
      ...base,
      usageCapState,
      plan: usage?.plan || null,
      limits: Array.isArray(usage?.limits) ? usage.limits : [],
      resetCredits: usage?.resetCredits || null,
      weeklyBreakdown: usage?.weeklyBreakdown || null,
      message: null,
    };
  } catch (error) {
    console.warn(`[insights/limits] ${base.name}: ${error.message}`);
    return { ...base, message: "Limits could not be loaded for this account", limits: [], resetCredits: null };
  }
}

async function codexAccounts() {
  const readings = getCodexBaseline();
  return (await getProviderConnections({ provider: "codex", isActive: true })).map((c) => ({
    id: c.id,
    name: c.name || c.email || c.id.slice(0, 8),
    limits: codexLimits(readings[c.id]),
  }));
}

// GET /api/insights/limits?refresh=1&codex=1
// `codex` lists the Codex accounts separately: the Claude panel shows `accounts`.
export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams;
    const force = params.get("refresh") === "1";
    const connections = (await getProviderConnections({ provider: "claude", isActive: true }))
      .filter((c) => c.authType === "oauth");
    const accounts = await Promise.all(connections.map((c) => readAccount(c, force)));
    accounts.sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
    return NextResponse.json({ success: true, data: { accounts, ...(params.get("codex") === "1" ? { codexAccounts: await codexAccounts() } : {}), fetchedAt: new Date().toISOString() }, message: "ok" });
  } catch (error) {
    console.error("[insights/limits] failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load plan limits" }, { status: 500 });
  }
}
