import "open-sse/index.js";

import {
  getProviderCredentials,
  markAccountUnavailable,
  clearAccountError,
  extractApiKey,
  isValidApiKey,
  accessLimitResponse,
} from "../services/auth.js";
import { handleAntigravityQuotaError, clearAntigravityStrikes } from "../services/antigravityQuota.js";
import { getSettings, getProviderConnectionById } from "@/lib/localDb";
import { getApiKeyByKey } from "@/lib/db/repos/apiKeysRepo.js";
import { getModelInfo, getComboModels, getComboSteps, comboLookupName } from "../services/model.js";
import { createStepPlan } from "../services/comboSteps.js";
import { planSpread, SPREAD } from "../services/comboSpread.js";
import { isSlotsBusy } from "open-sse/services/accountFallback.js";
import { getExhaustedProviderFallback } from "open-sse/utils/cursorIdeModels.js";
import { matchApiKeyEffort, migrateLegacyForceRules } from "open-sse/utils/apiKeyForce.js";
import { handleChatCore } from "open-sse/handlers/chatCore.js";
import { canRecoverMessages, recoverMessages } from "open-sse/services/messageRecovery.js";
import { messageThreadsEnabled, openMessageThread } from "open-sse/services/messageThreads.js";
import { cloneJson } from "open-sse/utils/sharedJson.js";
import { DEFAULT_HEADROOM_URL } from "@/lib/headroom/detect";
import { getTransform as getPxpipeTransform } from "@/lib/pxpipe/loader.js";
import { appendPxpipeEvent } from "@/lib/pxpipe/events.js";
import { clsDispatch } from "@/lib/hybridCls/protocol.js";
import { buildErrorBody, errorResponse, unavailableResponse, rateLimitedResponse, offHoursResponse } from "open-sse/utils/error.js";
import { inlineWaitMs, waitOrAbort } from "open-sse/services/rateLimitWait.js";
import { upstreamResponseHeaders } from "open-sse/utils/upstreamHeaders.js";
import { handleComboChat, handleFusionChat, detectRequiredCapabilities } from "open-sse/services/combo.js";
import { augmentModelsWithCapacityAdapter, withCapacityAdapterStripping, getActiveAdapterStrategy } from "open-sse/services/capacityAdapter.js";
import { handleBypassRequest } from "open-sse/utils/bypassHandler.js";
import { HTTP_STATUS, AGENT_LIMIT_HEADER } from "open-sse/config/runtimeConfig.js";
import { detectFormatByEndpoint } from "open-sse/translator/formats.js";
import { resolveSessionIdentity, clientSessionIdOf } from "open-sse/utils/sessionManager.js";
import { detectClientTool } from "open-sse/utils/clientDetector.js";
import { recordRequestError } from "@/lib/db/repos/requestErrorsRepo.js";
import { noteRejectedRequest, sessionKeyFor, warmConnectionFor } from "open-sse/services/liveSessions.js";
import { ensureSessionStore } from "@/lib/db/repos/sessionsRepo.js";
import { ensureKeepAlive } from "@/lib/keepAlive/setup.js";
import * as log from "../utils/logger.js";
import { updateProviderCredentials, checkAndRefreshToken } from "../services/tokenRefresh.js";
import { getProjectIdForConnection } from "open-sse/services/projectId.js";
import { getCodexConnectionLabel, resolveCodexGatewayConnection } from "../services/codexGateway.js";
import { stripModelContextMarker } from "open-sse/utils/modelMarkers.js";
import { getKeyAccessContext, enforceKeyAccess, filterAdapterModels } from "../services/keyAccess.js";
import { resolveSmartChoice } from "../services/systemoneRouter.js";
import { acquireAgentSlot, AGENT_SLOT_WAIT_MS, AGENT_LIMIT_RETRY_AFTER_S } from "../services/agentSlots.js";
import { parseSuffix } from "open-sse/translator/concerns/thinkingUnified.js";
import { lowerCap } from "open-sse/services/effortCap.js";
import { limitRuleFor } from "@/lib/limitRules.js";
import { ruleId } from "@/shared/utils/limitRuleModel.js";

/**
 * A lock from a 401/403 is an auth failure, not a rate limit: answering 429
 * "rate limited" sends clients into a backoff for a credential problem and
 * hides that the account needs attention. 429s from the provider keep the
 * rate-limited answer untouched.
 */
function authLockResponse(credentials, provider, model) {
  const authLocked = Boolean(credentials?.allRateLimited)
    && (credentials.lastErrorCode === HTTP_STATUS.UNAUTHORIZED || credentials.lastErrorCode === HTTP_STATUS.FORBIDDEN);
  if (!authLocked) return null;
  const detail = credentials.lastError ? ` Last error: ${credentials.lastError}` : "";
  return errorResponse(
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    `All ${provider} accounts failed authentication for ${model} (401/403) - no usable credential. Re-authorize the account.${detail}`
  );
}

// `retryAfter` in the body lets a combo whose members are all full set the header.
function agentLimitResponse({ scope, running, max }) {
  const body = {
    ...buildErrorBody(HTTP_STATUS.RATE_LIMITED, `Agent limit reached for ${scope}: ${running} of ${max} running`),
    retryAfter: new Date(Date.now() + AGENT_LIMIT_RETRY_AFTER_S * 1000).toISOString(),
  };
  return new Response(JSON.stringify(body), {
    status: HTTP_STATUS.RATE_LIMITED,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Retry-After": String(AGENT_LIMIT_RETRY_AFTER_S),
      [AGENT_LIMIT_HEADER]: "1",
    },
  });
}

// nginx buffers the body before it calls the router, so its headers are written
// after the upload. X-Upload-Time carries $request_time at that moment: seconds
// since the first byte of the request, which is the upload itself. Without it,
// X-Request-Start (t=<seconds.millis>, $msec) only shows the hop from nginx.
const MAX_UPLOAD_MS = 10 * 60 * 1000;
function uploadMsFrom(request, receivedAt) {
  const elapsed = Number(request?.headers?.get?.("x-upload-time"));
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed * 1000 < MAX_UPLOAD_MS) return Math.round(elapsed * 1000);
  const raw = request?.headers?.get?.("x-request-start") || "";
  const m = raw.match(/t=(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const startMs = Number(m[1]) * 1000;
  const diff = receivedAt - startMs;
  return Number.isFinite(diff) && diff >= 0 && diff < MAX_UPLOAD_MS ? Math.round(diff) : null;
}

// Strategy "spread": the seat of this conversation first, every other seat behind it.
// Without a plan the combo still runs its steps in chain order.
async function seatAgent({ combo, comboModels, comboSteps, body, liveSession, request }) {
  return planSpread({
    combo,
    steps: comboSteps || comboModels.map((model) => ({ model })),
    body,
    sessionId: liveSession?.id || null,
    client: liveSession?.clientTool || null,
    keyName: liveSession?.apiKeyName || null,
    bytes: Number(request?.headers?.get?.("content-length")) || 0,
    signal: request?.signal || null,
    onWait: (ms) => { if (liveSession?.timing) liveSession.timing.waitMs += ms; },
  }).catch((error) => {
    log.error("COMBO", `spread "${combo}" could not plan, using the chain order`, { error: error?.message || String(error) });
    return null;
  });
}

/**
 * Handle chat completion request
 * Supports: OpenAI, Claude, Gemini, OpenAI Responses API formats
 * Format detection and translation handled by translator
 */
export async function handleChat(request, clientRawRequest = null) {
  const receivedAt = Date.now();
  let body;
  try {
    body = await request.json();
  } catch {
    log.warn("CHAT", "Invalid JSON body");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }

  const pathname = new URL(request.url).pathname;
  // A client that sends only its new messages gets the full request put together here,
  // so nothing behind this point has to know about threads.
  const thread = messageThreadsEnabled() && pathname.endsWith("/v1/messages")
    ? openMessageThread({ body, headers: request.headers, apiKey: extractApiKey(request) })
    : null;
  if (thread?.response) {
    log.info("THREAD", "Conversation unknown, asking the client for all of it");
    return thread.response;
  }
  if (thread) {
    if (thread.type === "continue") log.info("THREAD", `Client sent ${thread.sent} of ${thread.body.messages.length} messages`);
    const full = { url: request.url, headers: thread.headers, signal: request.signal };
    return thread.follow(await answerChat(full, thread.body, clientRawRequest, receivedAt, pathname));
  }
  return answerChat(request, body, clientRawRequest, receivedAt, pathname);
}

async function answerChat(request, body, clientRawRequest, receivedAt, pathname) {
  if (body?.stream && canRecoverMessages(pathname, body, detectClientTool(Object.fromEntries(request.headers), body))) {
    // Each attempt re-enters normal authentication, spend limits, routing and slot
    // acquisition. Keep the original body untouched by in-place request transforms.
    return recoverMessages({
      signal: request.signal,
      log,
      dispatch: (route, signal) => routeChat(
        { url: request.url, headers: request.headers, signal }, cloneJson(body),
        clientRawRequest && { ...clientRawRequest, body: cloneJson(clientRawRequest.body) }, receivedAt, route,
      ),
    });
  }
  return routeChat(request, body, clientRawRequest, receivedAt);
}

async function routeChat(request, body, clientRawRequest, receivedAt, recovery = null) {
  // Build clientRawRequest for logging (if not provided)
  if (!clientRawRequest) {
    const url = new URL(request.url);
    clientRawRequest = {
      // A base URL that already ends in /v1 gives /v1/v1/...: one endpoint in the stats.
      endpoint: url.pathname.replace(/^\/v1\/v1\//, "/v1/"),
      body,
      headers: Object.fromEntries(request.headers.entries())
    };
  }
  // Claude Code marks a 1M-context request as `<model>[1m]`; the marker matches
  // no combo, alias or provider/model pair, so it must not reach resolution.
  // The capability travels in the anthropic-beta header, forwarded as-is.
  const { model: strippedModel, contextMarker } = stripModelContextMarker(body.model);
  if (contextMarker) body.model = strippedModel;

  const clientRequestedModel = body.model;
  const session = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
  const sessionId = session?.sessionId || null;

  // Request summary is emitted as the unified "▶" line in chatCore (has fmt/thinking/account)

  // Log API key (masked)
  const authHeader = request.headers.get("Authorization");
  const apiKey = extractApiKey(request);
  if (authHeader && apiKey) {
    const masked = log.maskKey(apiKey);
    log.debug("AUTH", `API Key: ${masked}`);
  } else {
    log.debug("AUTH", "No API key provided (local mode)");
  }

  // Enforce API key if enabled in settings
  const settings = await getSettings();
  if (settings.requireApiKey) {
    if (!apiKey) {
      log.warn("AUTH", "Missing API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    }
    const valid = await isValidApiKey(apiKey);
    if (!valid) {
      log.warn("AUTH", "Invalid API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
    }
  }

  const limited = await accessLimitResponse(request);
  if (limited) return limited;

  const keyRecord = apiKey ? await getApiKeyByKey(apiKey) : null;
  let modelStr = clientRequestedModel;
  if (keyRecord?.forceModel?.trim()) {
    modelStr = keyRecord.forceModel.trim();
    body = { ...body, model: modelStr };
    log.info("ROUTING", `API key "${keyRecord.name || keyRecord.id}" force model ${clientRequestedModel || "(none)"} → ${modelStr}`);
  }
  const apiKeyThinking = matchApiKeyEffort(
    migrateLegacyForceRules(keyRecord || {}),
    clientRequestedModel,
    modelStr,
  );

  // Live session for the dashboard and session instructions. Never blocks or
  // fails the request.
  await ensureSessionStore();
  ensureKeepAlive();
  const liveClientTool = detectClientTool(clientRawRequest?.headers || {}, body, clientRequestedModel);
  const liveClientSessionId = clientSessionIdOf(clientRawRequest?.headers, body);
  const liveSession = {
    id: sessionKeyFor({ apiKeyId: keyRecord?.id, clientTool: liveClientTool, clientSessionId: liveClientSessionId, body }),
    apiKeyId: keyRecord?.id || null,
    apiKeyName: keyRecord?.name || null,
    clientTool: liveClientTool || null,
    clientSessionId: liveClientSessionId,
    // Shared by every account attempt of this request, so the final attempt
    // reports the time spent waiting and on failed accounts before it.
    timing: { receivedAt, waitMs: 0, attempts: 0, uploadMs: uploadMsFrom(request, receivedAt) },
    recovery,
  };
  const keyPrompt = keyRecord?.customPrompt || "";
  // chatCore records every upstream attempt. A request that never got one,
  // because all accounts are locked, is recorded here once its outcome is known:
  // a combo may still have served it with another model.
  const settle = async (pending) => {
    const response = await pending;
    const rejected = liveSession.rejected;
    if (rejected && liveSession.timing.attempts === 0 && response?.status >= 400 && response.status !== 499) {
      recordRequestError({ ...rejected, requestedModel: clientRequestedModel, apiKey, clientTool: liveClientTool, durationMs: Date.now() - receivedAt });
      noteRejectedRequest({ sessionId: liveSession.id, model: rejected.model, provider: rejected.provider, receivedAt });
    }
    return response;
  };

  if (!modelStr) {
    log.warn("CHAT", "Missing model");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  }

  // Per-key access control: a restricted key may call only its listed combos and
  // models. Checked once on the requested target, before bypass, combo expansion
  // and any credential lookup; an allowed combo grants the members it routes to.
  const keyAccess = await getKeyAccessContext(request);
  const keyAccessDenied = await enforceKeyAccess(keyAccess, modelStr);
  if (keyAccessDenied) return keyAccessDenied;

  // Bypass naming/warmup requests before combo rotation to avoid wasting rotation slots
  const userAgent = request?.headers?.get("user-agent") || "";
  const bypassResponse = handleBypassRequest(body, modelStr, userAgent, !!settings.ccFilterNaming);
  if (bypassResponse) return bypassResponse.response || bypassResponse;

  const requiredCapabilities = detectRequiredCapabilities(body);

  // Check if model is a combo (has multiple models with fallback)
  const comboKey = comboLookupName(modelStr);
  const comboModels = await getComboModels(comboKey);
  if (comboModels) {
    // Check for combo-specific strategy first, fallback to global
    const comboStrategies = settings.comboStrategies || {};
    const comboSpecificStrategy = comboStrategies[comboKey]?.fallbackStrategy || comboStrategies[modelStr]?.fallbackStrategy;
    const comboStrategy = comboSpecificStrategy || settings.comboStrategy || "fallback";
    const comboFast = (comboStrategies[comboKey] || comboStrategies[modelStr])?.fast === true;
    const comboSteps = await getComboSteps(comboKey);
    const spread = comboStrategy === SPREAD ? await seatAgent({ combo: comboKey, comboModels, comboSteps, body, liveSession, request }) : null;
    const members = spread?.models || comboModels;
    const augmentedModels = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter(members, requiredCapabilities, settings), members);
    const adapterAdded = augmentedModels.filter((m) => !members.includes(m));

    if (comboStrategy === "fusion") {
      log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
      const plan = createStepPlan(comboSteps, 0);
      return settle(handleFusionChat({
        body,
        models: comboModels,
        handleSingleModel: (b, m, isPanel) => {
          let cleanRawReq = clientRawRequest;
          if (isPanel && clientRawRequest) {
            const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
            cleanRawReq = { ...clientRawRequest, body: cleanBody };
          }
          return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, 0, {
            skipCrossProviderFallback: true,
            // The judge has no other member to fall back to, so it may queue.
            waitForSlot: !isPanel,
            ...plan.take(m),
            apiKeyThinking,
            keyPrompt,
            liveSession,
            clientRequestedModel,
            fastMode: comboFast,
          });
        },
        log,
        comboName: comboKey,
        judgeModel: comboStrategies[comboKey]?.judgeModel || comboStrategies[modelStr]?.judgeModel,
        tuning: comboStrategies[comboKey]?.fusionTuning || comboStrategies[modelStr]?.fusionTuning,
      }));
    }

    const comboStickyLimit = settings.comboStickyRoundRobinLimit;
    const comboCfg = comboStrategies[comboKey] || comboStrategies[modelStr] || {};
    log.info("CHAT", `Combo "${comboKey}" with ${augmentedModels.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
    const plan = createStepPlan(spread?.steps || comboSteps, augmentedModels.length, {}, recovery?.previousConnection);
    const attempt = (b, m, step) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, 0, {
      skipCrossProviderFallback: true,
      apiKeyThinking,
      keyPrompt,
      liveSession,
      clientRequestedModel,
      fastMode: comboFast,
      ...step,
    });
    const runStep = spread ? spread.wrap(attempt) : attempt;
    return settle(plan.finish(handleComboChat({
      body,
      recovery,
      models: augmentedModels,
      handleSingleModel: withCapacityAdapterStripping((b, m) => runStep(b, m, plan.take(m)), adapterAdded),
      log,
      comboName: comboKey,
      comboStrategy,
      comboStickyLimit,
      sessionId,
      smartPolicy: comboCfg.smartPolicy || "smart",
      sessionSticky: comboCfg.sessionSticky !== false,
      confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
      resolveSmartChoice: comboStrategy === "smart"
        ? (b, m) => resolveSmartChoice({
            body: b,
            models: m,
            routerModel: comboCfg.routerModel,
            log,
          })
        : null,
    }), (model, step) => runStep(body, model, step))).finally(() => spread?.done());
  }

  // Single model request — may still switch to a capacity-adapter model if the
  // target lacks a capability the request needs (e.g. no vision, request has an image).
  const soloAugmented = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter([modelStr], requiredCapabilities, settings), [modelStr]);
  if (soloAugmented.length > 1) {
    const adapterAdded = soloAugmented.filter((m) => m !== modelStr);
    log.info("CHAT", `Capacity adapter for [${[...requiredCapabilities].join(",")}] on "${modelStr}" → trying ${soloAugmented.join(", ")}`);
    return settle(handleComboChat({
      body,
      recovery,
      models: soloAugmented,
      handleSingleModel: withCapacityAdapterStripping(
        (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, 0, {
          skipCrossProviderFallback: true,
          apiKeyThinking,
          keyPrompt,
          liveSession,
          clientRequestedModel,
        }),
        adapterAdded
      ),
      log,
      comboName: modelStr,
      comboStrategy: getActiveAdapterStrategy(requiredCapabilities, settings)
    }));
  }

  return settle(handleSingleModelChat(body, modelStr, clientRawRequest, request, apiKey, 0, {
    apiKeyThinking,
    keyPrompt,
    liveSession,
    clientRequestedModel,
    requestedModel: contextMarker ? `${modelStr.slice(modelStr.indexOf("/") + 1)}[${contextMarker}]` : null,
  }));
}

/**
 * Handle single model chat request
 */
async function handleSingleModelChat(body, modelStr, clientRawRequest = null, request = null, apiKey = null, fallbackDepth = 0, options = {}) {
  const modelInfo = await getModelInfo(modelStr, { literal: options.accounts?.length > 0 });
  // Resolution strips the suffix. Keep the intent local to this attempt, not on the shared fallback body.
  const routedThinking = parseSuffix(modelStr).override || options.routedThinking;

  // If provider is null, this might be a combo name - check and handle
  if (!modelInfo.provider) {
    const comboModels = await getComboModels(modelStr);
    if (comboModels) {
      const chatSettings = await getSettings();
      // Check for combo-specific strategy first, fallback to global
      const comboStrategies = chatSettings.comboStrategies || {};
      const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
      const comboStrategy = comboSpecificStrategy || chatSettings.comboStrategy || "fallback";
      const comboFast = options.fastMode === true || comboStrategies[modelStr]?.fast === true;
      const requiredCapabilities = detectRequiredCapabilities(body);
      // Nested combo (a combo member that is itself a combo): the access decision
      // was made on the outer target; only drop adapter models the key may not call.
      const keyAccess = await getKeyAccessContext(request);
      const comboSteps = await getComboSteps(modelStr);
      const spread = comboStrategy === SPREAD ? await seatAgent({ combo: modelStr, comboModels, comboSteps, body, liveSession: options.liveSession, request }) : null;
      const members = spread?.models || comboModels;
      const augmentedModels = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter(members, requiredCapabilities, chatSettings), members);
      const adapterAdded = augmentedModels.filter((m) => !members.includes(m));

      if (comboStrategy === "fusion") {
        log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
        const plan = createStepPlan(comboSteps, 0, options);
        return handleFusionChat({
          body,
          models: comboModels,
          handleSingleModel: (b, m, isPanel) => {
            let cleanRawReq = clientRawRequest;
            if (isPanel && clientRawRequest) {
              const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
              cleanRawReq = { ...clientRawRequest, body: cleanBody };
            }
            return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, 0, {
              skipCrossProviderFallback: true,
              // The judge has no other member to fall back to, so it may queue.
              waitForSlot: !isPanel && !options.skipCrossProviderFallback,
              ...plan.take(m),
              apiKeyThinking: options.apiKeyThinking,
              routedThinking,
              keyPrompt: options.keyPrompt,
              liveSession: options.liveSession,
              clientRequestedModel: options.clientRequestedModel,
              limitRules: options.limitRules,
              fastMode: comboFast,
            });
          },
          log,
          comboName: modelStr,
          judgeModel: comboStrategies[modelStr]?.judgeModel,
          tuning: comboStrategies[modelStr]?.fusionTuning,
        });
      }

      const comboStickyLimit = chatSettings.comboStickyRoundRobinLimit;
      const comboCfg = comboStrategies[modelStr] || {};
      const nestedSession = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
      const nestedSessionId = nestedSession?.sessionId || null;
      log.info("CHAT", `Combo "${modelStr}" with ${augmentedModels.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
      const plan = createStepPlan(spread?.steps || comboSteps, augmentedModels.length, options, options.liveSession?.recovery?.previousConnection);
      const attempt = (b, m, step) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, 0, {
        skipCrossProviderFallback: true,
        apiKeyThinking: options.apiKeyThinking,
        routedThinking,
        keyPrompt: options.keyPrompt,
        liveSession: options.liveSession,
        clientRequestedModel: options.clientRequestedModel,
        limitRules: options.limitRules,
        fastMode: comboFast,
        ...step,
      });
      const runStep = spread ? spread.wrap(attempt) : attempt;
      return plan.finish(handleComboChat({
        body,
        recovery: options.liveSession?.recovery,
        models: augmentedModels,
        handleSingleModel: withCapacityAdapterStripping((b, m) => runStep(b, m, plan.take(m)), adapterAdded),
        log,
        comboName: modelStr,
        comboStrategy,
        comboStickyLimit,
        sessionId: nestedSessionId,
        smartPolicy: comboCfg.smartPolicy || "smart",
        sessionSticky: comboCfg.sessionSticky !== false,
        confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
        resolveSmartChoice: comboStrategy === "smart"
          ? (b, m) => resolveSmartChoice({
              body: b,
              models: m,
              routerModel: comboCfg.routerModel,
              log,
            })
          : null,
      }), (model, step) => runStep(body, model, step)).finally(() => spread?.done());
    }
    log.warn("CHAT", "Invalid model format", { model: modelStr });
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");
  }

  const { provider, model } = modelInfo;
  // Rules of the Limits page: another target, a lower effort, or both.
  const limitRule = await limitRuleFor(provider, model, options.limitRules);
  const maxEffort = lowerCap(options.maxEffort, limitRule?.maxEffort);
  if (limitRule?.to) {
    log.info("ROUTING", `limit rule: ${provider}/${model} → ${limitRule.to}${maxEffort ? ` (effort up to ${maxEffort})` : ""}`);
    return handleSingleModelChat(body, limitRule.to, clientRawRequest, request, apiKey, fallbackDepth, {
      ...options, accounts: null, maxEffort, limitRules: [...(options.limitRules || []), ruleId(provider, model)],
    });
  }
  // Spend limits: provider/model-scoped rules and blocked models need the
  // resolved target. Combo members run through here one by one, so a blocked
  // member falls through to the next member like any other member error.
  const modelLimited = await accessLimitResponse(request, { provider, model });
  if (modelLimited) return modelLimited;
  const gateway = modelInfo.gateway || null;

  const fallbackToWorkingProvider = () => {
    if (options.skipCrossProviderFallback || fallbackDepth >= 2) return null;
    const fb = getExhaustedProviderFallback(provider, model);
    if (!fb || (fb.provider === provider && fb.model === model)) return null;
    const next = `${fb.provider}/${fb.model}`;
    log.warn("ROUTING", `provider fallback ${provider}/${model} → ${next}`);
    // The fallback target takes its own slot; do not keep this one meanwhile.
    slot.release();
    return handleSingleModelChat(body, next, clientRawRequest, request, apiKey, fallbackDepth + 1, { ...options, requestedModel: null });
  };

  // Routing shown in the unified "▶" line (client model → provider/model)

  // Extract userAgent from request
  const userAgent = request?.headers?.get("user-agent") || "";

  // Try with available accounts (fallback on errors)
  const excludeConnectionIds = new Set();
  let lastError = null;
  let lastStatus = null;
  const credentialOptions = {
    warmConnectionId: warmConnectionFor(options.liveSession?.id, provider),
    accounts: options.accounts || null,
    hasNextStep: options.hasNextStep === true,
  };

  if (gateway && provider === "codex" && (gateway.mode === "original" || gateway.mode === "account")) {
    const pinnedConnection = await resolveCodexGatewayConnection(gateway);
    if (!pinnedConnection) {
      const ref = gateway.mode === "account" ? `account "${gateway.accountRef}"` : "original Codex account";
      log.warn("AUTH", `Codex gateway could not resolve ${ref}`);
      return errorResponse(HTTP_STATUS.NOT_FOUND, `Codex gateway could not resolve ${ref}`);
    }
    credentialOptions.preferredConnectionId = pinnedConnection.id;
    credentialOptions.strictPreferred = !!gateway.strictAccount;
    log.info("ROUTING", `Codex gateway ${gateway.mode} pinned to ${getCodexConnectionLabel(pinnedConnection)}`);
  }
  let lastHeaders = null;
  let inlineWaitedMs = 0;

  // One agent slot per request, held across all account attempts. A combo member
  // does not queue: the combo moves on to its next model.
  const mayQueue = (options.waitForSlot ?? !options.skipCrossProviderFallback)
    && request?.headers?.get?.("x-wait-for-slot")?.toLowerCase() !== "false";
  const slot = await acquireAgentSlot({
    providerId: provider,
    modelId: parseSuffix(model).cleanModel,
    waitMs: mayQueue ? AGENT_SLOT_WAIT_MS : 0,
    signal: request?.signal,
  });
  if (options.liveSession?.timing) options.liveSession.timing.waitMs += slot.waitedMs;
  if (slot.aborted) return errorResponse(499, "Client closed request");
  if (slot.blocked) {
    // A full combo member is no failure, the combo tries its next model.
    if (mayQueue) recordRequestError({ provider, model, requestedModel: options.requestedModel || model, apiKey, status: HTTP_STATUS.RATE_LIMITED, message: `Agent limit reached: ${slot.blocked.running} of ${slot.blocked.max} running`, durationMs: slot.waitedMs });
    log.warn("CHAT", `[${provider}/${model}] agent limit reached for ${slot.blocked.scope} (${slot.blocked.running}/${slot.blocked.max})`);
    return agentLimitResponse(slot.blocked);
  }
  // Set once a successful response owns the slot; it then frees it when it ends.
  let slotHandedOver = false;

  try {
    while (true) {
      const credentials = await getProviderCredentials(provider, excludeConnectionIds, model, { ...credentialOptions, requestedModel: options.requestedModel || model });

      if (credentials?.slotsFull) {
        options.onSlotsFull?.();
        log.info("CHAT", `[${provider}/${model}] all agent slots busy, trying the next step`);
        return agentLimitResponse({ scope: `${provider}/${model}`, ...credentials.slotsFull });
      }

      // Every account is locked, but the earliest frees within seconds (a key's
      // per-minute limit): wait here and try again instead of failing the
      // request. Accounts tried in this request are given another chance.
      if (credentials?.allRateLimited && Number(credentials.lastErrorCode) === HTTP_STATUS.NOT_FOUND) {
        const fallbackResponse = await fallbackToWorkingProvider();
        if (fallbackResponse) return fallbackResponse;
        return errorResponse(HTTP_STATUS.NOT_FOUND, "Model not found for this provider");
      }
      // A step with chosen accounts hands over to the next step instead of waiting.
      const handsOver = options.accounts?.length > 0 && options.hasNextStep === true;
      if (credentials?.allRateLimited && !handsOver && !authLockResponse(credentials, provider, model)) {
        const waitMs = inlineWaitMs(credentials.retryAfter, inlineWaitedMs);
        if (waitMs > 0) {
          log.info("CHAT", `[${provider}/${model}] all accounts limited, waiting ${Math.ceil(waitMs / 1000)}s for the earliest reset`);
          const stillThere = await waitOrAbort(waitMs, request?.signal);
          if (!stillThere) return errorResponse(499, "Client closed request");
          inlineWaitedMs += waitMs;
          if (options.liveSession?.timing) options.liveSession.timing.waitMs += waitMs;
          excludeConnectionIds.clear();
          continue;
        }
      }

      // All accounts unavailable — try a working provider so Claude Code / combos
      // still answer when Gemini/Kimi/Grok/Cursor have no key or are quota'd.
      if (!credentials || credentials.allRateLimited) {
        const fallbackResponse = await fallbackToWorkingProvider();
        if (fallbackResponse) return fallbackResponse;
        const authLocked = authLockResponse(credentials, provider, model);
        if (credentials?.allRateLimited && !credentials.offHours && options.liveSession) {
          options.liveSession.rejected ??= authLocked
            ? { provider, model, status: authLocked.status, message: "Not sent: every account failed authentication" }
            : { provider, model, status: HTTP_STATUS.RATE_LIMITED, message: `Not sent: every account is limited until ${credentials.retryAfter || "an unknown time"}` };
        }
        if (authLocked) {
          log.warn("CHAT", `[${provider}/${model}] all accounts locked by authentication errors (lastErrorCode=${credentials.lastErrorCode})`);
          return authLocked;
        }
        if (credentials?.offHours) {
          log.warn("CHAT", `[${provider}/${model}] ${credentials.lastError}`);
          return offHoursResponse(credentials.lastError, credentials.retryAfter);
        }
        if (credentials?.allRateLimited) {
          // A rate limit is a 429 with the exact time the first account frees,
          // not a 503: clients (Claude Code) then wait and resend on their own.
          log.warn("CHAT", `[${provider}/${model}] all accounts rate limited (${credentials.retryAfterHuman})`);
          return rateLimitedResponse(provider, model, credentials.retryAfter, credentials.retryAfterHuman);
        }
        if (excludeConnectionIds.size === 0) {
          log.warn("AUTH", `No active credentials for provider: ${provider}`);
          return errorResponse(HTTP_STATUS.NOT_FOUND, `No active credentials for provider: ${provider}`);
        }
        log.warn("CHAT", "No more accounts available", { provider });
        return errorResponse(lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE, lastError || "All accounts unavailable", lastHeaders);
      }

      // Account selection shown in the unified "▶" line (acc:...)
      if (options.liveSession?.timing) options.liveSession.timing.attempts += 1;
      const attemptStartedAt = Date.now();
      const refreshedCredentials = await checkAndRefreshToken(provider, credentials);

      // Ensure real project ID is available for providers that need it (P0 fix: cold miss)
      if (provider === "antigravity" && !refreshedCredentials.projectId) {
        const pid = await getProjectIdForConnection(credentials.connectionId, refreshedCredentials.accessToken, provider);
        if (pid) {
          refreshedCredentials.projectId = pid;
          // Persist to DB in background so subsequent requests have it immediately
          updateProviderCredentials(credentials.connectionId, { projectId: pid }).catch(() => { });
        }
      }

      // chatCore reports when this attempt's upstream call starts and ends.
      let attemptStarted = false;
      let attemptEnded = false;
      let attemptSucceeded = false;

      // Use shared chatCore
      const chatSettings = await getSettings();
      const providerThinking = (chatSettings.providerThinking || {})[provider] || null;
      const result = await handleChatCore({
        body: { ...body, model: `${provider}/${model}` },
        modelInfo: { provider, model, rule: modelInfo.rule || null, routedThinking },
        requestedModel: options.clientRequestedModel || body.model || modelStr,
        fastMode: options.fastMode === true,
        apiKeyThinking: options.apiKeyThinking,
        maxEffort: maxEffort || null,
        keyPrompt: options.keyPrompt,
        liveSession: options.liveSession,
        clientSignal: request?.signal || null,
        credentials: refreshedCredentials,
        log,
        clientRawRequest,
        connectionId: credentials.connectionId,
        onSlotStarted: () => {
          attemptStarted = true;
          options.onAttemptStart?.();
        },
        onSlotReleased: () => {
          attemptEnded = true;
          options.onAttemptEnd?.();
          // A failed attempt keeps the slot for the next account.
          if (attemptSucceeded) slot.release();
        },
        userAgent,
        apiKey,
        ccFilterNaming: !!chatSettings.ccFilterNaming,
        rtkEnabled: !!chatSettings.rtkEnabled,
        headroomEnabled: !!chatSettings.headroomEnabled,
        headroomUrl: chatSettings.headroomUrl || DEFAULT_HEADROOM_URL,
        headroomCompressUserMessages: !!chatSettings.headroomCompressUserMessages,
        headroomTimeoutMs: chatSettings.headroomTimeoutMs,
        headroomMaxPayloadBytes: chatSettings.headroomMaxPayloadBytes,
        headroomCacheSafe: chatSettings.headroomCacheSafe !== false,
        cavemanEnabled: !!chatSettings.cavemanEnabled,
        cavemanLevel: chatSettings.cavemanLevel || "full",
        ponytailEnabled: !!chatSettings.ponytailEnabled,
        ponytailLevel: chatSettings.ponytailLevel || "full",
        customPromptEnabled: !!chatSettings.customPromptEnabled,
        customPrompt: chatSettings.customPrompt || "",
        pxpipeEnabled: !!chatSettings.pxpipeEnabled,
        pxpipeMinChars: chatSettings.pxpipeMinChars,
        pxpipeTimeoutMs: chatSettings.pxpipeTimeoutMs,
        // Lazily warms the in-process module on first use; null when not installed (fail-open)
        pxpipeTransform: chatSettings.pxpipeEnabled ? await getPxpipeTransform() : null,
        onPxpipeEvent: appendPxpipeEvent,
        providerThinking,
        // Per-provider user overrides (custom headers / connect timeout) from settings
        providerOverrides: (chatSettings.providerOverrides || {})[provider] || null,
        hybridCls: await clsDispatch(provider, refreshedCredentials, options.liveSession),
        // Detect source format by endpoint + body
        sourceFormatOverride: request?.url ? detectFormatByEndpoint(new URL(request.url).pathname, body) : null,
        onCredentialsRefreshed: async (newCreds) => {
          await updateProviderCredentials(credentials.connectionId, {
            ...newCreds,
            existingProviderSpecificData: credentials.providerSpecificData,
            testStatus: "active"
          });
        },
        // 401 retry in chatCore reads the freshest row here, so a token rotated
        // by the quota ping since account selection is used instead of a refresh.
        reloadCredentials: async () => {
          if (!credentials.connectionId) return null;
          const fresh = await getProviderConnectionById(credentials.connectionId).catch(() => null);
          if (!fresh) return null;
          return {
            accessToken: fresh.accessToken,
            refreshToken: fresh.refreshToken,
            apiKey: fresh.apiKey,
            idToken: fresh.idToken,
            expiresAt: fresh.expiresAt || fresh.tokenExpiresAt,
            lastRefreshAt: fresh.lastRefreshAt,
          };
        },
        onRequestSuccess: async () => {
          await clearAccountError(credentials.connectionId, credentials, model);
          // "Consecutive" strikes: a success clears the breaker for this pair.
          clearAntigravityStrikes(credentials.connectionId, model);
        }
      });

      if (result.success) {
        if (options.liveSession?.recovery) options.liveSession.recovery.connection = credentials.connectionId;
        slotHandedOver = true;
        attemptSucceeded = true;
        // Already over (non-stream, aborted), or answered without an upstream call.
        if (attemptEnded || !attemptStarted) slot.release();
        return result.response;
      }

      // Client closed the request: nothing left to serve, no account to blame.
      if (result.status === 499 || request?.signal?.aborted) return result.response;

      if (isSlotsBusy(result.status, result.error)) options.onSlotsFull?.();

      // Antigravity 409/429: refresh live quota to get exact resetAt before locking
      let quotaResetMs = null;
      let resetsAtMs = result.resetsAtMs;
      if (provider === "antigravity" && (result.status === 409 || result.status === 429)) {
        quotaResetMs = await handleAntigravityQuotaError(
          credentials.connectionId, result.status, model,
          refreshedCredentials.accessToken, credentials.providerSpecificData
        );
        if (quotaResetMs) resetsAtMs = quotaResetMs;
      }

      // Exhausted Antigravity model is blocked only in RAM cache until upstream resetAt.
      // Do not persist a modelLock_* for this path.
      const shouldFallback = provider === "antigravity" && quotaResetMs
        ? true
        : (await markAccountUnavailable(credentials.connectionId, result.status, result.error, provider, model, resetsAtMs, result.lockScope)).shouldFallback;

      if (shouldFallback) {
        log.warn("FALLBACK", `⇄ ACC:${credentials.connectionName} UNAVAILABLE (${result.status}) → NEXT ACCOUNT`);
        excludeConnectionIds.add(credentials.connectionId);
        // Time lost on this account counts as waiting, not as router work.
        if (options.liveSession?.timing) options.liveSession.timing.waitMs += Date.now() - attemptStartedAt;
        lastError = result.error;
        lastStatus = result.status;
        lastHeaders = upstreamResponseHeaders(result.response?.headers);
        continue;
      }

      return result.response;
    }
  } finally {
    if (!slotHandedOver) slot.release();
  }
}
