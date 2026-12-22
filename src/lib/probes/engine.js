// Probe through the router engine with the account pinned: token refresh,
// headers and translation as for real traffic. Deliberately not handleChat:
// no combos, aliases, fallback, token savers, custom prompts, account locks or
// error records can happen here, and nothing of it is reachable over HTTP.

import "open-sse/index.js";

import { handleChatCore } from "open-sse/handlers/chatCore.js";
import { FORMATS } from "open-sse/translator/formats.js";
import { parseSuffix } from "open-sse/translator/concerns/thinkingUnified.js";
import { TOKEN_SAVER_HEADER } from "open-sse/config/runtimeConfig.js";
import { getProjectIdForConnection } from "open-sse/services/projectId.js";
import { getSettings, getProviderConnectionById } from "@/lib/localDb";
import { getProviderCredentials } from "@/sse/services/auth.js";
import { checkAndRefreshToken, updateProviderCredentials } from "@/sse/services/tokenRefresh.js";
import * as log from "@/sse/utils/logger.js";
import { isBusyBody, markBusy, markError, measureStream } from "./measure.js";

const AUTH_STATUSES = new Set([401, 403]);

export async function probeViaEngine(row, { task, connection, model: requested, signal }) {
  const provider = task.provider;
  // Like chat.js: the thinking suffix travels in requestedModel only.
  const model = parseSuffix(requested).cleanModel;
  const credentials = await getProviderCredentials(provider, new Set(), model, {
    preferredConnectionId: connection.id,
    strictPreferred: true,
    requestedModel: requested,
  });
  if (credentials?.allRateLimited) {
    if (AUTH_STATUSES.has(credentials.lastErrorCode)) return markError(row, "Account is locked after an authentication error");
    return markBusy(row, "Account is rate limited or outside its limits");
  }
  if (!credentials || credentials.connectionId !== connection.id) return markError(row, "Account is not available");

  const refreshed = await checkAndRefreshToken(provider, credentials);
  if (provider === "antigravity" && !refreshed.projectId) {
    const projectId = await getProjectIdForConnection(connection.id, refreshed.accessToken, provider);
    if (projectId) refreshed.projectId = projectId;
  }
  const settings = await getSettings();
  if (signal.aborted) return row;

  const body = {
    model: `${provider}/${model}`,
    messages: [{ role: "user", content: task.prompt }],
    max_tokens: task.maxTokens,
    stream: true,
    stream_options: { include_usage: true },
  };
  const startedAt = Date.now();
  const result = await handleChatCore({
    body,
    modelInfo: { provider, model },
    requestedModel: `${provider}/${requested}`,
    credentials: refreshed,
    connectionId: connection.id,
    log,
    clientRawRequest: {
      endpoint: "/v1/chat/completions",
      body,
      headers: { accept: "text/event-stream", [TOKEN_SAVER_HEADER]: "off" },
    },
    sourceFormatOverride: FORMATS.OPENAI,
    providerOverrides: settings.providerOverrides?.[provider] || null,
    clientSignal: signal,
    probe: true,
    // Rotated tokens have to be stored, or the account loses its session.
    onCredentialsRefreshed: (next) => updateProviderCredentials(connection.id, {
      ...next,
      existingProviderSpecificData: credentials.providerSpecificData,
    }),
    reloadCredentials: async () => {
      const fresh = await getProviderConnectionById(connection.id).catch(() => null);
      return fresh && {
        accessToken: fresh.accessToken,
        refreshToken: fresh.refreshToken,
        apiKey: fresh.apiKey,
        idToken: fresh.idToken,
        expiresAt: fresh.expiresAt || fresh.tokenExpiresAt,
        lastRefreshAt: fresh.lastRefreshAt,
      };
    },
  });

  if (!result.success) {
    row.totalMs = Date.now() - startedAt;
    if (isBusyBody(result.status, result.error)) return markBusy(row);
    return markError(row, result.error || `HTTP ${result.status}`);
  }
  if (!result.response?.body) return markError(row, "No output received");
  const reader = result.response.body.getReader();
  const cancel = () => { reader.cancel().catch(() => {}); };
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
  return measureStream(row, reader, startedAt);
}
