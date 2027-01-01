// OpenAI-compatible nodes have no common usage API. Some hosts report what is
// left of a plan or a balance.
import { getDeepRelayUsage } from "./deeprelay.js";
import { getOpenScaleBalance } from "./openscale.js";
import { getVoltaUsage } from "./volta.js";

// planKeys: the host also reports something for keys with agent slots. OpenScale
// does not, its balance belongs to the pay-as-you-go key of the same account.
const READERS = {
  "api.openscale.so": { read: getOpenScaleBalance, planKeys: false },
  "api.deeprelay.ai": { read: getDeepRelayUsage, planKeys: true },
  "app.apivolta.com": { read: getVoltaUsage, planKeys: true },
};

const hasAgentSlots = (connection) => Number(connection?.providerSpecificData?.maxAgents) > 0;

function readerOf(connection) {
  if (!String(connection?.provider || "").startsWith("openai-compatible-")) return null;
  try {
    const reader = READERS[new URL(connection.providerSpecificData?.baseUrl).hostname];
    return reader && (reader.planKeys || !hasAgentSlots(connection)) ? reader.read : null;
  } catch {
    return null;
  }
}

export const reportsUsage = (connection) => readerOf(connection) !== null;

/** What the host reports for this account, null when it reports nothing. */
export async function getCompatibleUsage(connection, proxyOptions = null) {
  const read = readerOf(connection);
  return read ? read(connection.apiKey, proxyOptions) : null;
}
