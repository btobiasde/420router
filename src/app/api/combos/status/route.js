import { NextResponse } from "next/server";
import { getModelAliases, getProviderConnections, getProviderNodes } from "@/lib/localDb";
import { getInFlightCount } from "@/lib/db/repos/usageRepo.js";
import { getExpectedResetAt } from "open-sse/services/accountFallback.js";

export const dynamic = "force-dynamic";

const LOCK_PREFIX = "modelLock_";

function activeLocks(connection) {
  const locks = {};
  for (const key of Object.keys(connection)) {
    if (!key.startsWith(LOCK_PREFIX) || !connection[key]) continue;
    const model = key.slice(LOCK_PREFIX.length);
    const until = getExpectedResetAt(connection, model);
    if (until) locks[model] = until;
  }
  return locks;
}

// GET /api/combos/status - what the combo editor needs to know about each account right now
export async function GET() {
  try {
    const [connections, nodes, rules] = await Promise.all([getProviderConnections(), getProviderNodes(), getModelAliases()]);
    const accounts = connections.map((c) => ({
      id: c.id,
      provider: c.provider,
      name: c.displayName || c.name || c.email || c.id.slice(0, 8),
      priority: c.priority ?? null,
      active: c.isActive !== false,
      running: getInFlightCount(c.id),
      max: Number(c.providerSpecificData?.maxAgents) || null,
      locks: activeLocks(c),
    }));
    const prefixes = Object.fromEntries(nodes.filter((node) => node.prefix).map((node) => [node.prefix, node.id]));
    return NextResponse.json({ success: true, data: { accounts, prefixes, rules: rules || {} } });
  } catch (error) {
    console.error("Error loading combo status:", error);
    return NextResponse.json({ success: false, message: "Failed to load the account status" }, { status: 500 });
  }
}
