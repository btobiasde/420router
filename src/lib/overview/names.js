import { getApiKeys, getProviderConnections, getProviderNodes } from "@/lib/localDb";
import { hashApiKey } from "@/lib/db/repos/requestErrorsRepo.js";
import { AI_PROVIDERS, getProviderByAlias } from "@/shared/constants/providers";

/** Display names for ids stored in usage and error rows. */
export async function loadDisplayNames() {
  const [connections, nodes, keys] = await Promise.all([getProviderConnections(), getProviderNodes(), getApiKeys()]);
  const nodeNames = new Map(nodes.filter((n) => n.name).map((n) => [n.id, n.name]));
  const accounts = new Map(connections.map((c) => [c.id, c.name || c.email || c.id.slice(0, 8)]));
  const keyNames = new Map(keys.map((k) => [hashApiKey(k.key), k.name || "Unnamed key"]));
  return {
    connections,
    provider: (id) => nodeNames.get(id) || (getProviderByAlias(id) || AI_PROVIDERS[id])?.name || id,
    account: (id) => accounts.get(id) || null,
    key: (hash) => (hash ? keyNames.get(hash) || "Deleted key" : null),
  };
}
