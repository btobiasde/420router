// Gives the cache keep-alive (open-sse/services/cacheKeepAlive.js) what it needs
// from the app: settings, the account a conversation ran on, usage booking.

import { configureKeepAlive } from "open-sse/services/cacheKeepAlive.js";
import { noteSessionKeepAlive } from "open-sse/services/liveSessions.js";
import { saveUsageStats } from "open-sse/handlers/chatCore/requestDetail.js";
import { getSettings } from "@/lib/localDb";
import { getProviderCredentials } from "@/sse/services/auth.js";
import { checkAndRefreshToken } from "@/sse/services/tokenRefresh.js";

export const KEEP_ALIVE_CLIENT = "keepalive";
export const KEEP_ALIVE_ENDPOINT = "/keepalive";

let configured = false;

export function ensureKeepAlive() {
  if (configured) return;
  configured = true;
  configureKeepAlive({
    loadSettings: async () => (await getSettings()).keepAlive,
    // The cache belongs to one account. Locks, usage caps and usage hours of
    // that account apply to a ping like to any request; no other account steps in.
    resolveCredentials: async (provider, connectionId, model) => {
      const credentials = await getProviderCredentials(provider, null, model, { preferredConnectionId: connectionId, strictPreferred: true });
      if (!credentials?.connectionId || credentials.connectionId !== connectionId) return null;
      return checkAndRefreshToken(provider, credentials);
    },
    bookUsage: ({ provider, model, usage, connectionId, apiKey }) => saveUsageStats({
      provider, model, tokens: usage, connectionId, apiKey, endpoint: KEEP_ALIVE_ENDPOINT,
      requestedModel: model, clientTool: KEEP_ALIVE_CLIENT, silent: true,
    }),
    noteSession: noteSessionKeepAlive,
    providerOverrides: async (provider) => ((await getSettings()).providerOverrides || {})[provider] || null,
  });
}
