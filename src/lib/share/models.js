// Chat model ids a shared key can call right now, built from local data only:
// opening a share link must never make the router contact an upstream.
import { buildModelsList } from "@/app/api/v1/models/route.js";
import { accountRestrictionForRecord } from "@/lib/access/enforce.js";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo.js";
import { FREE_PROVIDERS, resolveProviderId } from "@/shared/constants/providers.js";
import { getComboModels, getModelInfo } from "@/sse/services/model.js";
import { enforceKeyAccess, filterModelsListForKey } from "@/sse/services/keyAccess.js";

// A custom provider without a prefix would publish its internal node id.
const NODE_ID_PREFIX_RE = /^[^/]*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[^/]*\//i;

// Mirrors routing: a combo is callable when at least one path through it ends
// at a provider with an account that the owner's account may use.
async function buildCallableCheck(apiKey) {
  const connections = await getProviderConnections();
  const available = new Set([
    ...connections.filter((conn) => conn.isActive !== false).map((conn) => conn.provider),
    ...Object.keys(FREE_PROVIDERS).filter((id) => FREE_PROVIDERS[id]?.noAuth),
  ]);
  const restriction = await accountRestrictionForRecord(apiKey);

  async function isCallable(modelStr, visited = new Set()) {
    const members = await getComboModels(modelStr);
    if (members) {
      if (visited.has(modelStr)) return false;
      visited.add(modelStr);
      for (const member of members) {
        if (await isCallable(member, visited)) return true;
      }
      return false;
    }
    const info = await getModelInfo(modelStr);
    if (!info?.provider || !info.model) return false;
    return available.has(resolveProviderId(info.provider)) && !restriction(info);
  }

  return isCallable;
}

function keyAccessContext(apiKey) {
  if (!apiKey.access?.restricted) return null;
  return { keyId: apiKey.id, keyName: apiKey.name || apiKey.id, allow: apiKey.access.allow || [], _sets: null };
}

async function candidateIds(apiKey) {
  const access = keyAccessContext(apiKey);
  // A forced model replaces whatever the client asks for, so it is the only one.
  const forced = apiKey.forceModel?.trim();
  if (forced) return (await enforceKeyAccess(access, forced)) ? [] : [forced];

  if (access && !access.allow.length) return [];
  const catalog = await buildModelsList(["llm"], { localOnly: true, keyRecord: access ? { access } : null });
  return (await filterModelsListForKey(access, catalog)).map((entry) => entry.id);
}

export async function getShareModels(apiKey) {
  const isCallable = await buildCallableCheck(apiKey);
  const models = [];
  for (const id of await candidateIds(apiKey)) {
    if (!NODE_ID_PREFIX_RE.test(id) && !/[\p{Cc}\p{Cf}]/u.test(id) && await isCallable(id)) models.push(id);
  }
  return { models };
}
