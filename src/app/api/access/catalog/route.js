import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { listUsageProviderStats, listUsageModelStats } from "@/lib/db/repos/usersRepo.js";
import { listDistinctConnectionProviders } from "@/lib/db/repos/connectionsRepo.js";
import { getProviderNodes } from "@/lib/db/repos/nodesRepo.js";
import { PROVIDERS } from "@/lib/access/catalog.js";
import { roundUsd } from "@/lib/access/limits.js";

export const dynamic = "force-dynamic";

const CATALOG_DAYS = 60;

function staticProviderLabel(id) {
  return PROVIDERS.find((provider) => provider.id === id)?.label || id;
}

export async function GET() {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const since = new Date(Date.now() - CATALOG_DAYS * 86400000).toISOString();
    const [providerStats, modelStats, connectionProviders, nodes] = await Promise.all([
      listUsageProviderStats(since),
      listUsageModelStats(since),
      listDistinctConnectionProviders(),
      getProviderNodes(),
    ]);
    const nodeNames = {};
    for (const node of nodes) {
      if (node?.id && node?.name) nodeNames[node.id] = node.name;
    }
    const labelFor = (id) => nodeNames[id] || staticProviderLabel(id);

    const providerMap = new Map();
    for (const row of providerStats) {
      providerMap.set(row.provider, {
        id: row.provider,
        label: labelFor(row.provider),
        cost: roundUsd(row.cost),
        requests: row.requests,
      });
    }
    for (const id of connectionProviders) {
      if (!providerMap.has(id)) {
        providerMap.set(id, { id, label: labelFor(id), cost: 0, requests: 0 });
      }
    }
    for (const node of nodes) {
      if (node?.id && !providerMap.has(node.id)) {
        providerMap.set(node.id, {
          id: node.id,
          label: nodeNames[node.id] || node.id,
          cost: 0,
          requests: 0,
        });
      }
    }
    const providers = [...providerMap.values()].sort(
      (a, b) => b.cost - a.cost || b.requests - a.requests || a.label.localeCompare(b.label)
    );

    const models = modelStats.map((row) => ({
      id: row.model,
      model: row.model,
      provider: row.provider,
      providerLabel: labelFor(row.provider),
      cost: roundUsd(row.cost),
      requests: row.requests,
    }));

    return NextResponse.json({
      success: true,
      data: { providers, models },
      message: "Catalog loaded",
    });
  } catch (error) {
    return accessError(error);
  }
}
