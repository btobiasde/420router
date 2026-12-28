import { NextResponse } from "next/server";
import { getCombos, getModelAliases, getProviderConnections, getProviderNodes, getSettings } from "@/lib/localDb";
import { getInFlightCount } from "@/lib/db/repos/usageRepo.js";
import { getExpectedResetAt } from "open-sse/services/accountFallback.js";
import { activeSteps } from "@/lib/combos/steps.js";
import { describeSpread, SPREAD } from "@/sse/services/comboSpread.js";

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

async function spreadCombos(combos, strategies) {
  const spread = {};
  for (const combo of combos) {
    if (strategies?.[combo.name]?.fallbackStrategy !== SPREAD) continue;
    const steps = combo.steps?.length ? activeSteps(combo.steps) : (combo.models || []).map((model) => ({ model }));
    spread[combo.name] = await describeSpread(combo.name, steps);
  }
  return spread;
}

// GET /api/combos/status - what the combo editor needs to know about each account right now
export async function GET() {
  try {
    const [connections, nodes, rules, combos, settings] = await Promise.all([getProviderConnections(), getProviderNodes(), getModelAliases(), getCombos(), getSettings()]);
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
    return NextResponse.json({ success: true, data: { accounts, prefixes, rules: rules || {}, spread: await spreadCombos(combos, settings?.comboStrategies) } });
  } catch (error) {
    console.error("Error loading combo status:", error);
    return NextResponse.json({ success: false, message: "Failed to load the account status" }, { status: 500 });
  }
}
