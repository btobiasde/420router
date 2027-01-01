import { detectFormat, getTargetFormat, resolveTransport } from "../services/provider.js";
import { translateRequest } from "../translator/index.js";
import { applyThinking, extractThinking, stripThinkingSuffix } from "../translator/concerns/thinkingUnified.js";
import { FORMATS } from "../translator/formats.js";
import { ROLE } from "../translator/schema/roles.js";
import { normalizeClaudePassthrough, isClaudeCompactRequest, anchorClaudeCache, keepEffortCached, tolerateHistoryEdits } from "../translator/formats/claude.js";
import { anchorClearedHistory } from "../services/clearedHistoryCache.js";
import { restoreClearedOutputs } from "../services/clearedOutputs.js";
import { restoreRemovedMedia } from "../services/removedMedia.js";
import { followThread, planThread, threadRefusal, upstreamThreadsEnabled } from "../services/upstreamThreads.js";
import { createStreamController } from "../utils/streamHandler.js";
import { refreshWithRetry } from "../services/tokenRefresh.js";
import { createRequestLogger } from "../utils/requestLogger.js";
import { getModelTargetFormat, getModelSupportedFormats, getModelStrip, getModelUpstreamId, getModelType, PROVIDER_ID_TO_ALIAS } from "../config/providerModels.js";
import { PROVIDERS } from "../config/providers.js";
import { isSlotsBusy } from "../services/accountFallback.js";
import { capEffort } from "../services/effortCap.js";
import { createErrorResult, describeUpstreamError, parseUpstreamError, formatProviderError } from "../utils/error.js";
import { upstreamResponseHeaders } from "../utils/upstreamHeaders.js";
import { HTTP_STATUS, TOKEN_SAVER_HEADER, PENDING_SLOT_MAX_MS } from "../config/runtimeConfig.js";
import { handleBypassRequest } from "../utils/bypassHandler.js";
import { trackPendingRequest, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { recordRequestError } from "@/lib/db/repos/requestErrorsRepo.js";
import { getExecutor } from "../executors/index.js";
import { supportsGrokCliReasoningEffort } from "../config/grokCli.js";
import { buildRequestDetail, extractRequestConfig, extractClientIp } from "./chatCore/requestDetail.js";
import { buildSavingsContext, effortLabel } from "./chatCore/savingsContext.js";
import { probePrefix } from "../utils/prefixProbe.js";
import { trackPrefix } from "../services/prefixTracker.js";
import { captureKeepAlive } from "../services/cacheKeepAlive.js";
import { applyFastMode, dropFastMode, isFastModeRefusal, isFastRequest, pauseFastMode } from "../services/fastMode.js";
import { handleForcedSSEToJson } from "./chatCore/sseToJsonHandler.js";
import { handleNonStreamingResponse } from "./chatCore/nonStreamingHandler.js";
import { handleStreamingResponse, buildOnStreamComplete } from "./chatCore/streamingHandler.js";
import { shouldApplyCavemanPrompt, shouldDisableCodeBuddyCnReasoning } from "./chatCore/cavemanGuard.js";
import { detectClientTool, isNativePassthrough } from "../utils/clientDetector.js";
import { dedupeTools } from "../utils/toolDeduper.js";
import { takeRenamedToolNames } from "../utils/opencodeFingerprint.js";
import { injectCaveman } from "../rtk/caveman.js";
import { injectPonytail } from "../rtk/ponytail.js";
import { injectCustomPrompt } from "../rtk/customPrompt.js";
import { compressMessages, formatRtkLog } from "../rtk/index.js";
import { stripBillingHeader } from "../utils/claudeCloaking.js";
import { compressWithHeadroom, formatHeadroomLog, formatHeadroomSizeLog, isHeadroomPhantomSavings, SKIP_PAYLOAD_TOO_LARGE, SKIP_NO_FRESH_OUTPUT } from "../rtk/headroom.js";
import { compressWithPxpipe } from "../rtk/pxpipe.js";
import { getCapabilitiesForModel } from "../providers/capabilities.js";
import { stripUnsupportedModalities } from "../translator/concerns/modality.js";
import { prefetchRemoteImages } from "../translator/concerns/prefetch.js";
import { parseSuffix, injectThinkingIntent, thinkingConfigFromProviderMode } from "../translator/concerns/thinkingUnified.js";
import { defaultClaudeToolType, shouldDefaultClaudeToolType } from "../translator/concerns/toolCall.js";
import { resolveSessionId } from "../utils/sessionManager.js";
import { applySessionInstructions, beginSessionRequest, getSession } from "../services/liveSessions.js";

/**
 * Core chat handler - shared between SSE and Worker
 * @param {object} options.body - Request body
 * @param {object} options.modelInfo - { provider, model }
 * @param {object} options.credentials - Provider credentials
 * @param {string} options.sourceFormatOverride - Override detected source format (e.g. "openai-responses")
 */
/**
 * Remove translator-internal continuity fields from the outbound upstream
 * body. The Responses→Chat request translator stashes reasoning
 * `encrypted_content` on assistant messages so a later openai→responses
 * round-trip can restore the store=false continuity blob; that stash must
 * never reach an upstream provider. Chat-native proxies reject the unknown
 * assistant-message field and answer every turn with a literal "400" body
 * (observed with multi-turn Codex sessions via OpenAI-compatible nodes).
 */
export function stripContinuityFields(body) {
  if (!body || !Array.isArray(body.messages)) return body;
  for (const msg of body.messages) {
    if (msg && typeof msg === "object") {
      delete msg.encrypted_content;
      delete msg.reasoning_encrypted_content;
    }
  }
  return body;
}

export async function handleChatCore({ body, modelInfo, credentials, log, onCredentialsRefreshed, reloadCredentials, onRequestSuccess, onDisconnect, clientRawRequest, connectionId, userAgent, apiKey, ccFilterNaming, rtkEnabled, headroomEnabled, headroomUrl, headroomCompressUserMessages, headroomTimeoutMs, headroomMaxPayloadBytes, headroomCacheSafe = true, cavemanEnabled, cavemanLevel, ponytailEnabled, ponytailLevel, customPromptEnabled, customPrompt, pxpipeEnabled, pxpipeMinChars, pxpipeTimeoutMs, pxpipeTransform, onPxpipeEvent, sourceFormatOverride, providerThinking, providerOverrides, hybridCls = null, requestedModel, apiKeyThinking, keyPrompt = "", liveSession = null, clientSignal = null, onSlotStarted = null, onSlotReleased = null, probe = false, fastMode = false, maxEffort = null }) {
  const { provider, model } = modelInfo;
  const originalModel = requestedModel || clientRawRequest?.body?.model || body?.model;
  const requestStartTime = Date.now();
  // Stable per-session color so all lines of one CLI conversation share a tag
  const sessionSeed = (() => {
    try {
      return resolveSessionId({ headers: clientRawRequest?.headers, body, connectionId, scope: provider });
    } catch {
      return connectionId || "";
    }
  })();
  const reqTag = log?.tagForSession ? log.tagForSession(sessionSeed) : (log?.nextTag ? log.nextTag() : "");

  const sourceFormat = sourceFormatOverride || detectFormat(body);
  // /v1/responses sets sourceFormatOverride=openai-responses even after the
  // body was flattened to chat `messages` (input deleted). Translating
  // responses→responses then no-ops, Codex sees no history, model greets.
  const requestSourceFormat = (
    sourceFormat === FORMATS.OPENAI_RESPONSES
    && Array.isArray(body?.messages)
    && body.messages.length > 0
    && !(Array.isArray(body.input) && body.input.length > 0)
  ) ? FORMATS.OPENAI : sourceFormat;

  // Check for bypass patterns (warmup, skip, cc naming)
  const bypassResponse = handleBypassRequest(body, model, userAgent, ccFilterNaming);
  if (bypassResponse) return bypassResponse;

  const alias = PROVIDER_ID_TO_ALIAS[provider] || provider;
  const modelTargetFormat = getModelTargetFormat(alias, model);
  // Multi-endpoint providers: pick transport matching sourceFormat → zero translation.
  // Per-model guard: only use the transport when the model declares support for that
  // sourceFormat — opencode-go models differ in endpoint support (kimi/glm only do
  // /chat/completions), so without this guard a claude-format request would wrongly
  // route kimi to /messages.
  const modelSupportedFormats = getModelSupportedFormats(alias, model);
  const runtimeTransport = resolveTransport(provider, sourceFormat);
  // Per-model guard: when a model declares supportedFormats, only use the
  // sourceFormat-matched transport if that format is declared (opencode-go models
  // differ — kimi/glm only do /chat/completions). Undeclared models keep the
  // upstream default (use the transport), preserving behavior for glm/deepseek/...
  // When the client's wire format is NOT among the model's supportedFormats, fall
  // back to the transport for the model's declared targetFormat so the URL always
  // matches the translated body. Without this, a Responses-only model (e.g. Muse
  // Spark: supportedFormats ["openai-responses"]) requested by an OpenAI client is
  // translated to the Responses body (`input`) yet POSTed to the default Chat
  // Completions URL, and upstream rejects it: "unknown parameter `input`".
  const modelTargetTransport = modelTargetFormat ? resolveTransport(provider, modelTargetFormat) : null;
  const useTransport = (!modelSupportedFormats || modelSupportedFormats.includes(sourceFormat))
    ? runtimeTransport
    : modelTargetTransport;
  // A source-format-matched endpoint keeps the request lossless. Prefer it
  // over a model-level targetFormat, which is only the fallback for clients
  // whose wire format has no supported transport (for example MiniMax-M3:
  // OpenAI clients should stay on /chat/completions; other clients can fall
  // back to its declared Claude target).
  const targetFormat = useTransport?.format || modelTargetFormat || getTargetFormat(provider, credentials);
  if (useTransport && credentials) credentials.runtimeTransport = useTransport;
  const stripList = getModelStrip(alias, model);

  // Claude clients can change effort mid-conversation without rewriting the cached prefix.
  // Read the latest change before translators discard the system message.
  if (requestSourceFormat === FORMATS.CLAUDE && Array.isArray(body.messages)) {
    const change = body.messages.findLast((msg) => msg?.role === ROLE.SYSTEM && typeof msg.output_config?.effort === "string");
    if (change) {
      body = {
        ...body,
        output_config: { ...body.output_config, effort: change.output_config.effort },
        messages: body.messages.map((msg) => {
          if (msg?.role !== ROLE.SYSTEM || !msg.output_config?.effort) return msg;
          const { output_config, ...message } = msg;
          return message;
        }),
      };
    }
  }
  const keyCfg = thinkingConfigFromProviderMode(apiKeyThinking);
  const suffix = parseSuffix(body?.model).override || modelInfo.routedThinking || parseSuffix(originalModel).override;
  const clientThinking = extractThinking(body);
  const providerDefault = !clientThinking || clientThinking.mode === "auto"
    ? thinkingConfigFromProviderMode(providerThinking?.mode) : null;
  const chosen = keyCfg || suffix || providerDefault;
  const capped = capEffort(chosen && chosen.mode !== "auto" ? chosen : clientThinking, maxEffort,
    { provider, model, baseUrl: credentials?.providerSpecificData?.baseUrl });
  const forced = capped || chosen;
  const hasOverride = forced && forced.mode !== "auto";
  if (hasOverride) {
    body = injectThinkingIntent(body, forced);
    const src = capped ? `limit ${maxEffort}` : keyCfg ? "api key" : suffix ? "model suffix" : "provider settings";
    log?.info?.("THINKING", `forced ${forced.mode}${forced.level ? `=${forced.level}` : forced.budget != null ? `=${forced.budget}` : ""} (${src})`);
  }

  // Operator messages for this session, placed before translation so every
  // provider format gets them. chat.js hands each attempt its own body copy.
  if (liveSession?.id) {
    const delivered = applySessionInstructions(body, liveSession.id, requestSourceFormat);
    if (delivered.length) log?.info?.("SESSION", `delivered ${delivered.length} instruction(s) to ${liveSession.id}`);
  }

  // Resolve the tier from the winning intent. An alias suffix must not override a key a second time.
  const upstreamModel = getModelUpstreamId(alias, stripThinkingSuffix(model), body);

  // Per-request opt-out: client can bypass all token savers via header
  const tokenSaverEnabled = clientRawRequest?.headers?.[TOKEN_SAVER_HEADER]?.toLowerCase() !== "off";

  // Cursor's translator rewrites tool_result into user text, so RTK must run on
  // the source body before translation. Every other pair translates the tool
  // shapes 1:1 — keep the post-translate pass there so those providers are
  // untouched (and a retry never re-compresses an already-compressed body).
  const preTranslateRtk = provider === "cursor"
    ? compressMessages(body, tokenSaverEnabled && rtkEnabled)
    : null;
  const preTranslateRtkLine = formatRtkLog(preTranslateRtk);
  if (preTranslateRtkLine) console.log(preTranslateRtkLine);

  const clientRequestedStreaming = body.stream === true || sourceFormat === FORMATS.ANTIGRAVITY || sourceFormat === FORMATS.GEMINI || sourceFormat === FORMATS.GEMINI_CLI;
  const providerRequiresStreaming = PROVIDERS[provider]?.forceStream === true;
  let stream = providerRequiresStreaming ? true : (body.stream !== false);

  // Image generation models require non-streaming (Google v1internal:generateContent)
  const modelType = getModelType(alias, model);
  const isImageGenModel = modelType === "imageGen" || /image|imagen|image-generation/i.test(model);
  if (isImageGenModel && (provider === "antigravity" || provider === "gemini-cli")) {
    stream = false;
  }

  // DeepSeek-TUI: interactive TUI panel sends stream:true and needs SSE.
  // Non-interactive mode (-p flag) sends without stream and can't parse SSE.
  // Only force non-streaming when client didn't explicitly request it.
  const detectedTool = detectClientTool(clientRawRequest?.headers || {}, body);
  if (detectedTool === "deepseek-tui" && body.stream !== true) stream = false;

  // Check client Accept header preference for non-streaming requests
  // This fixes AI SDK compatibility where clients send Accept: application/json
  const acceptHeader = clientRawRequest?.headers?.accept || "";
  const clientPrefersJson = acceptHeader.includes("application/json");
  const clientPrefersSSE = acceptHeader.includes("text/event-stream");
  if (clientPrefersJson && !clientPrefersSSE && body.stream !== true && !providerRequiresStreaming) {
    stream = false;
  }

  const reqLogger = await createRequestLogger(sourceFormat, targetFormat, model);
  if (clientRawRequest) reqLogger.logClientRawRequest(clientRawRequest.endpoint, clientRawRequest.body, clientRawRequest.headers);
  reqLogger.logRawRequest(body);
  log?.debug?.("FORMAT", `${sourceFormat} → ${targetFormat} | stream=${stream}`);

  // Native passthrough: CLI tool and provider are the same ecosystem
  // Skip all translation/normalization — only model and Bearer are swapped
  // `probe` is set by the in-process probe runner only, never from a request.
  const clientTool = probe ? "probe" : detectClientTool(clientRawRequest?.headers || {}, clientRawRequest?.body || body, originalModel);
  // cc/ model prefix infers clientTool=claude for OpenAI chat clients.
  // Passthrough would forward that body to Anthropic, which rejects role:system in messages[0].
  // A gateway that serves Anthropic's own API takes Claude Code requests as they are.
  const servesAnthropicApi = targetFormat === FORMATS.CLAUDE && !!PROVIDERS[provider]?.quirks?.anthropicApi;
  const passthrough = isNativePassthrough(clientTool, servesAnthropicApi ? "anthropic" : provider)
    && !(clientTool === "claude" && requestSourceFormat !== FORMATS.CLAUDE)
    && !(clientTool === "codex" && requestSourceFormat !== FORMATS.OPENAI_RESPONSES)
    && !(clientTool === "antigravity" && requestSourceFormat !== FORMATS.ANTIGRAVITY);

  // Expose raw client headers to translators/executors for session-id resolution
  if (credentials) credentials.rawHeaders = clientRawRequest?.headers || {};

  // Auto-strip media blocks the model can't read (vision/audio/pdf) before translation.
  if (!passthrough) {
    const caps = getCapabilitiesForModel(provider, model);
    if (stripUnsupportedModalities(body, requestSourceFormat, caps)) {
      log?.debug?.("MODALITY", `stripped unsupported media for ${provider}/${model}`);
    }
    // Convert remote image URLs to base64 for targets that can't fetch URLs.
    try {
      const n = await prefetchRemoteImages(body, sourceFormat, targetFormat, { signal: undefined });
      if (n > 0) log?.debug?.("MODALITY", `prefetched ${n} remote image(s) for ${targetFormat}`);
    } catch (e) { log?.warn?.("MODALITY", `image prefetch failed: ${e.message}`); }
  }

  let translatedBody;
  let toolNameMap;
  let customToolNames;
  if (passthrough) {
    log?.debug?.("PASSTHROUGH", `${clientTool} → ${provider} | native lossless`);
    translatedBody = { ...body, model: stripThinkingSuffix(upstreamModel) };
    if (provider === "codex" && (hasOverride || translatedBody.reasoning_effort || clientThinking?.mode === "none")) {
      const native = {};
      applyThinking(sourceFormat, upstreamModel, native, provider, hasOverride ? forced : clientThinking);
      const reasoning = clientRawRequest?.body?.reasoning ?? translatedBody.reasoning;
      if (native.reasoning_effort) {
        translatedBody.reasoning = {
          ...(typeof reasoning?.summary === "string" && native.reasoning_effort !== "none" ? { summary: reasoning.summary } : {}),
          effort: native.reasoning_effort,
        };
      }
      delete translatedBody.reasoning_effort;
      delete translatedBody.thinking;
    }
    if (clientTool === "claude" && hasOverride) {
      applyThinking(sourceFormat, upstreamModel, translatedBody, provider, forced);
    }
    // Normalize newer Cowork/CC beta shapes (adaptive thinking, mid-conversation system) the API rejects
    if (clientTool === "claude") normalizeClaudePassthrough(translatedBody, translatedBody.model, provider);
    // A prepaid Console key must not carry Claude Code's subscription billing
    // block: Anthropic then answers "credit balance is too low" despite credits.
    if (servesAnthropicApi || (provider === "claude" && credentials?.apiKey && !credentials?.accessToken)) {
      translatedBody = stripBillingHeader(translatedBody);
    }
  } else {
    translatedBody = translateRequest(requestSourceFormat, targetFormat, upstreamModel, body, stream, credentials, provider, reqLogger, stripList, connectionId, clientTool);
    if (!translatedBody) {
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, `Failed to translate request for ${requestSourceFormat} → ${targetFormat}`);
    }
    toolNameMap = translatedBody._toolNameMap;
    delete translatedBody._toolNameMap;
    customToolNames = translatedBody._customToolNames;
    delete translatedBody._customToolNames;
    translatedBody.model = stripThinkingSuffix(upstreamModel);
    stripContinuityFields(translatedBody);
  }

  // Tool normalization: MCP-equivalent built-in dedup (Claude clients) + same-name
  // dedup for DeepSeek models (upstream rejects duplicate tool names on all endpoints).
  if (Array.isArray(translatedBody.tools)) {
    const { tools: deduped, stripped } = dedupeTools(translatedBody.tools, { clientTool, model, messages: translatedBody.messages });
    if (stripped.length > 0) {
      translatedBody.tools = deduped;
      log?.debug?.("TOOLDEDUP", `stripped ${stripped.length}: ${stripped.slice(0, 3).join(", ")}${stripped.length > 3 ? "..." : ""}`);
    }
  }

  // Token savers: applied at the final body just before dispatch
  // Covers both passthrough (source shape) and translated (target shape) flows
  const finalFormat = passthrough ? sourceFormat : targetFormat;

  // Request line: one correlated summary (fmt + thinking + counts + account)
  if (log?.line) {
    const clientModel = clientRawRequest?.body?.model || `${provider}/${model}`;
    const msgN = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || body.messages?.length || body.input?.length || 0;
    const toolN = translatedBody.tools?.length || body.tools?.length || 0;
    const fmtStr = passthrough ? `FMT: ${sourceFormat} (passthrough)` : `FMT: ${sourceFormat}→${targetFormat}`;
    const showThinking = provider !== "grok-cli" || supportsGrokCliReasoningEffort(model);
    const think = showThinking ? log.fmtThink?.(extractThinking(translatedBody)) : null;
    const acc = credentials?.connectionName || credentials?.connectionId?.slice(0, 8) || "-";
    const parts = [
      `POST ${clientModel} → ${provider}/${model}`,
      fmtStr,
      stream ? "STREAM" : "JSON",
      `${msgN} MSG`,
    ];
    if (toolN) parts.push(`${toolN} TOOL`);
    if (think) parts.push(`THINK:${think}`);
    parts.push(`ACC:${acc}`);
    log.line(reqTag, "▶", parts.join(" · "));
  }

  // TTS models don't support tool messages/function calling
  if (getModelType(alias, model) === "tts" && translatedBody.messages) {
    translatedBody.messages = translatedBody.messages.filter(msg => msg.role !== "tool");
    delete translatedBody.tools;
  }

  if (shouldDisableCodeBuddyCnReasoning({ sourceFormat, provider, model })) {
    translatedBody.reasoning_effort = "none";
    delete translatedBody.reasoning_summary;
    log?.debug?.("REASONING", `disabled for ${provider}/${model} on ${sourceFormat}`);
  }

  // Claude tool schema requires `type` to be explicitly set; strict gateways (e.g., MiniMax)
  // reject legacy payloads that omit it with HTTP 400. Default to "custom" when missing.
  // Provider-scoped via quirks (shouldDefaultClaudeToolType): only gateways that declare
  // requireClaudeToolType get the explicit type. Applying it unconditionally breaks
  // Claude-format endpoints that only accept the legacy typeless tool shape — DeepSeek's
  // Anthropic-compatible endpoint 400s with "unknown variant `custom`" (#3905).
  if (shouldDefaultClaudeToolType(provider, finalFormat, translatedBody.tools, PROVIDERS)) {
    translatedBody.tools = defaultClaudeToolType(translatedBody.tools);
  }

  // Compact must keep the summary prompt and the real transcript. Compressors rewrite both.
  const compactRequest = isClaudeCompactRequest(translatedBody);
  if (compactRequest) log?.info?.("COMPACT", `${provider}/${model} | skip compress`);
  const compressEnabled = tokenSaverEnabled && !compactRequest;

  // RTK: compress tool_result content. Skipped when already done pre-translate.
  const rtkStats = preTranslateRtk || compressMessages(translatedBody, compressEnabled && rtkEnabled);

  // Headroom: optional external proxy compression; fail open if proxy is absent.
  const headroomDiagnostics = {};
  const headroomStats = await compressWithHeadroom(translatedBody, { enabled: compressEnabled && headroomEnabled, url: headroomUrl, model: upstreamModel, format: finalFormat, compressUserMessages: headroomCompressUserMessages, timeoutMs: headroomTimeoutMs, maxPayloadBytes: headroomMaxPayloadBytes, cacheSafe: headroomCacheSafe !== false, diagnostics: headroomDiagnostics });
  const headroomLine = formatHeadroomLog(headroomStats);
  const headroomSizeLine = formatHeadroomSizeLog(headroomDiagnostics);
  if (headroomLine) {
    log?.info?.("HEADROOM", `${headroomLine}${headroomSizeLine ? ` | ${headroomSizeLine}` : ""}`);
    if (isHeadroomPhantomSavings(headroomStats, headroomDiagnostics)) {
      log?.warn?.("HEADROOM", `reported token delta, but messages and outbound JSON shrank <5% | ${formatHeadroomSizeLog(headroomDiagnostics)}`);
    }
  } else if (compressEnabled && headroomEnabled) {
    const reason = headroomDiagnostics.reason || "compression unavailable";
    const level = reason.startsWith(SKIP_PAYLOAD_TOO_LARGE) || reason === SKIP_NO_FRESH_OUTPUT ? "debug" : "warn";
    log?.[level]?.("HEADROOM", `skipped: ${reason}${headroomDiagnostics.endpoint ? ` (${headroomDiagnostics.endpoint})` : ""}`);
  }
  if (headroomDiagnostics.replayed) log?.debug?.("HEADROOM", `replayed ${headroomDiagnostics.replayed} compressed block(s) from earlier turns`);

  // Token-saver flags accumulator for the single "⚙" log line below.
  const xf = [];

  if (rtkStats?.hits?.length) xf.push(`RTK:${rtkStats.hits.length}`);

  // Injected prompts also go into compact requests: they sit in the system prefix,
  // and a compact request without them misses the cache of the whole conversation.

  // Caveman: inject terse-style system prompt
  if (tokenSaverEnabled && cavemanEnabled && cavemanLevel) {
    if (shouldApplyCavemanPrompt({ sourceFormat, provider, model })) {
      injectCaveman(translatedBody, finalFormat, cavemanLevel);
      xf.push(`CAVEMAN:${cavemanLevel}`);
    } else {
      log?.debug?.("CAVEMAN", `skipped for ${provider}/${model} on ${sourceFormat}`);
    }
  }

  // Ponytail: inject lazy-senior-dev system prompt
  if (tokenSaverEnabled && ponytailEnabled && ponytailLevel) {
    injectPonytail(translatedBody, finalFormat, ponytailLevel);
    xf.push(`PONYTAIL:${ponytailLevel}`);
  }

  // Custom prompt: user-authored instruction, independent of the savers above
  if (customPromptEnabled && injectCustomPrompt(translatedBody, finalFormat, customPrompt)) {
    xf.push(`CUSTOMPROMPT:${customPrompt.trim().length}c`);
  }

  // Per-key prompt, after the global one so the shared part keeps its position.
  // Not gated on the token-saver switch: it is an instruction, not a saver.
  if (keyPrompt && injectCustomPrompt(translatedBody, finalFormat, keyPrompt)) {
    xf.push(`KEYPROMPT:${keyPrompt.trim().length}c`);
  }

  // PXPIPE: image bulky context (Claude-format bodies only), last saver before dispatch
  let pxpipeSummary = null;
  if (pxpipeEnabled) {
    const pxpipeResult = await compressWithPxpipe(translatedBody, {
      enabled: true, format: finalFormat, model: upstreamModel,
      minChars: pxpipeMinChars, timeoutMs: pxpipeTimeoutMs, transform: pxpipeTransform,
    });
    pxpipeSummary = pxpipeResult.summary;
    if (pxpipeResult.body) translatedBody = pxpipeResult.body;
    if (pxpipeSummary?.applied) xf.push(`PXPIPE:${pxpipeSummary.imageCount}img`);
    try { onPxpipeEvent?.({ provider, model, ...pxpipeSummary }); } catch { /* stats must not break requests */ }
  }

  if (xf.length && log?.line) log.line(reqTag, "⚙", xf.join(" · "));

  // Facts for the Insights page, persisted into usageHistory.meta. Fail-open:
  // a broken stats path must never break the request.
  let savings = null;
  try {
    savings = buildSavingsContext({
      rtkStats,
      headroomStats,
      headroomPhantom: headroomLine ? isHeadroomPhantomSavings(headroomStats, headroomDiagnostics) : false,
      savers: xf.map((f) => f.split(":")[0].toLowerCase()),
      effort: effortLabel(extractThinking(translatedBody)),
      rule: modelInfo?.rule || null,
    });
  } catch { savings = null; }

  // Claude Code leaves old screenshots out once a request gets large. Back in place they
  // keep the cached prefix and the thinking blocks valid.
  if (passthrough && clientTool === "claude" && provider === "claude") {
    const media = restoreRemovedMedia(translatedBody, liveSession?.apiKeyId);
    if (media?.restored || media?.removed) {
      log?.info?.("MEDIA", `${provider}/${model} | ${media.restored} removed image(s) back in place${media.removed ? `, ${media.removed} removed at the request limit` : ""}, ${(media.bytes / 1e6).toFixed(1)} MB`);
    }
  }

  // Kilo Code and OpenCode clear old tool outputs, which costs a rewrite of the cache.
  if (!passthrough && !probe && provider === "claude" && finalFormat === FORMATS.CLAUDE) {
    const outputs = restoreClearedOutputs(translatedBody, liveSession?.apiKeyId, { contextTokens: getSession(liveSession?.id)?.contextTokens });
    if (outputs) {
      log?.info?.("CACHE", `${provider}/${model} | ${outputs.released
        ? `large context, accepting ${outputs.released} cleared tool output(s)`
        : `${outputs.restored} cleared tool output(s) back in place`}`);
    }
  }

  // Pin cache breakpoints to the final body — every saver above can reshape
  // system/tools/messages, and a stale anchor costs a full prefix rewrite.
  if (passthrough && clientTool === "claude") anchorClaudeCache(translatedBody, provider);
  if (!passthrough && !probe && provider === "claude" && finalFormat === FORMATS.CLAUDE && anchorClearedHistory(translatedBody, liveSession?.id)) {
    log?.info?.("CACHE", `${provider}/${model} | client cleared more tool outputs, reading the cache up to the previous end`);
  }
  if (finalFormat === FORMATS.CLAUDE && !probe) {
    keepEffortCached(translatedBody, provider, liveSession?.id);
    tolerateHistoryEdits(translatedBody, provider);
  }

  let fast = applyFastMode(translatedBody, provider, { forced: fastMode, clientSpeed: body?.speed, connectionId });

  // Diagnostics only (PREFIX_PROBE=1): log where consecutive requests of one
  // conversation stop sharing a byte-identical prefix. Never mutates the body.
  if (targetFormat === FORMATS.CLAUDE) probePrefix({ body: translatedBody, clientTool, conversationId: `${connectionId || ""}:${sessionSeed}`, log });
  // Fingerprint of what goes upstream: names the reason when this request turns
  // out to write the conversation to the cache again.
  const prefixInfo = probe ? null : trackPrefix({ sessionId: liveSession?.id, body: translatedBody, model, connectionId });

  const executor = getExecutor(provider);
  // In-flight slot of this request (agent slots, quota view, account selection).
  // Every end path calls releaseSlot; only the first call counts, so a request can
  // never be released twice and free the slot of another request.
  trackPendingRequest(model, provider, connectionId, true, false, clientTool);
  onSlotStarted?.();
  let slotHeld = true;
  let clientAbortListener = null;
  const slotLeakTimer = setTimeout(() => {
    if (slotHeld) log?.warn?.("PENDING", `${provider}/${model} slot still held after ${Math.round(PENDING_SLOT_MAX_MS / 60000)} min, releasing`);
    releaseSlot();
  }, PENDING_SLOT_MAX_MS);
  slotLeakTimer.unref?.();
  function releaseSlot(error = false) {
    if (!slotHeld) return;
    slotHeld = false;
    clearTimeout(slotLeakTimer);
    if (clientAbortListener) clientSignal?.removeEventListener?.("abort", clientAbortListener);
    trackPendingRequest(model, provider, connectionId, false, error && !probe, clientTool);
    onSlotReleased?.();
  }
  appendRequestLog({ model, provider, connectionId, status: "PENDING" }).catch(() => { });
  const sessionHandle = beginSessionRequest({
    sessionId: liveSession?.id || null,
    apiKeyId: liveSession?.apiKeyId || null,
    apiKeyName: liveSession?.apiKeyName || null,
    clientTool,
    clientSessionId: liveSession?.clientSessionId || null,
    model,
    provider,
    connectionId,
    effort: savings?.effort || null,
    body,
    startedAt: requestStartTime,
    timing: liveSession?.timing || null,
    prefix: prefixInfo,
  });

  const msgCount = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || translatedBody.request?.contents?.length || 0;
  log?.debug?.("REQUEST", `${provider.toUpperCase()} | ${model} | ${msgCount} msgs`);

  // At most one failure per attempt, whichever error path sees it first.
  let failureRecorded = false;
  const recordFailure = (status, message) => {
    // A failing probe must not show up as an account problem.
    if (probe || failureRecorded || clientSignal?.aborted) return;
    failureRecorded = true;
    recordRequestError({ provider, model, requestedModel: originalModel, connectionId, apiKey, clientTool, status, message, durationMs: Date.now() - requestStartTime });
  };

  // Set once a response stream runs: books what an interrupted request has used.
  let finalizeInterrupted = null;

  const streamController = createStreamController({
    onDisconnect: (reason) => {
      releaseSlot();
      sessionHandle.end({ ok: false, aborted: true });
      finalizeInterrupted?.();
      if (onDisconnect) onDisconnect(reason);
    },
    onError: (error) => {
      releaseSlot(true);
      sessionHandle.end({ ok: false });
      finalizeInterrupted?.();
      recordFailure(HTTP_STATUS.BAD_GATEWAY, `Stream interrupted: ${error?.message || "unknown error"}`);
    },
    onSettled: () => releaseSlot(),
    log, provider, model, reqTag
  });

  // The client went away (closed socket / cancelled request): stop the upstream
  // request right away. Without this a request whose client left before the
  // response was handed back (header wait, combo empty-peek) kept running unread
  // until the stall timeout and held its agent slot the whole time.
  if (clientSignal) {
    if (clientSignal.aborted) {
      streamController.handleDisconnect("client_aborted");
      return createErrorResult(499, "Client closed request");
    }
    clientAbortListener = () => streamController.handleDisconnect("client_aborted");
    clientSignal.addEventListener?.("abort", clientAbortListener, { once: true });
  }

  const proxyOptions = {
    connectionProxyEnabled: credentials?.providerSpecificData?.connectionProxyEnabled === true,
    connectionProxyUrl: credentials?.providerSpecificData?.connectionProxyUrl || "",
    connectionNoProxy: credentials?.providerSpecificData?.connectionNoProxy || "",
    vercelRelayUrl: credentials?.providerSpecificData?.vercelRelayUrl || "",
    // Strict pools must never silently fall back to a direct connection —
    // honored on the Cursor AgentService h2 path and in proxyFetch (#4333).
    proxyPoolId: credentials?.providerSpecificData?.connectionProxyPoolId || null,
    strictProxy: credentials?.providerSpecificData?.strictProxy === true,
  };

  if (proxyOptions.vercelRelayUrl) {
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    const poolId = credentials?.providerSpecificData?.connectionProxyPoolId || "none";
    log?.info?.("PROXY", `${provider.toUpperCase()} | ${model} | conn=${connectionName} | pool=${poolId} | vercel-relay=${proxyOptions.vercelRelayUrl}`);
  } else if (proxyOptions.connectionProxyEnabled && proxyOptions.connectionProxyUrl) {
    let maskedProxyUrl = proxyOptions.connectionProxyUrl;
    try {
      const parsed = new URL(proxyOptions.connectionProxyUrl);
      const host = parsed.hostname || "";
      const port = parsed.port ? `:${parsed.port}` : "";
      const protocol = parsed.protocol || "http:";
      maskedProxyUrl = `${protocol}//${host}${port}`;
    } catch {
      // Keep raw if URL parsing fails
    }

    const poolId = credentials?.providerSpecificData?.connectionProxyPoolId || "none";
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    log?.info?.("PROXY", `${provider.toUpperCase()} | ${model} | conn=${connectionName} | pool=${poolId} | url=${maskedProxyUrl}`);
  }

  if (proxyOptions.connectionProxyEnabled && proxyOptions.connectionNoProxy) {
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    log?.debug?.("PROXY", `${provider.toUpperCase()} | ${model} | conn=${connectionName} | no_proxy=${proxyOptions.connectionNoProxy}`);
  }

  // Execute request
  let providerResponse, providerUrl, providerHeaders, finalBody;
  // Most executors return their registry format. Cursor AgentService is an
  // exception: it is decoded by the executor into OpenAI-compatible output.
  let providerResponseFormat = targetFormat;
  // Anthropic sends no headers on a non-streaming call until the whole answer
  // is generated, so a long Fable/xhigh turn ran into the header timeout
  // ("502 fetch connect timeout") and was retried every 3 min without end.
  // Stream upstream instead; the non-streaming handler rebuilds the JSON.
  const upstreamStream = stream || (targetFormat === FORMATS.CLAUDE && (provider === "claude" || provider === "anthropic" || servesAnthropicApi));
  const cls = hybridCls && !probe && !credentials?.runtimeTransport?.baseUrl
    && targetFormat === FORMATS.OPENAI && hybridCls.model === translatedBody.model ? hybridCls : null;

  // A long conversation goes to Anthropic as a thread: only the new messages of a turn
  // are sent. "thread" continues or starts one, "replay" starts over, "plain" sends all.
  const threads = provider === "claude" && !probe && upstreamThreadsEnabled();
  let threadPlan = null;
  const encodeFor = (mode) => {
    // The executor repeats a request after a network error or a 5xx: same bytes again.
    let encoded = null;
    return (wire, headers) => {
      if (encoded === null) {
        threadPlan = mode === "plain" ? null : planThread({
          body: wire, headers, connectionId, replay: mode === "replay", closing: compactRequest,
          onSkip: (reason) => log?.info?.("THREAD", `${provider}/${model} | not used: ${reason}`),
        });
        encoded = JSON.stringify(threadPlan ? threadPlan.body : wire);
      }
      Object.assign(headers, threadPlan?.headers);
      return encoded;
    };
  };
  try {
    if (upstreamStream && !stream) translatedBody.stream = true;
    const send = (mode) => executor.execute({
      model,
      body: translatedBody,
      stream: upstreamStream,
      credentials,
      providerSessionId: sessionSeed,
      clientTool,
      signal: streamController.signal,
      log,
      proxyOptions,
      providerOverrides,
      clsHeaders: cls?.headers,
      encodeBody: threads ? encodeFor(mode) : null,
    });
    const dispatch = async () => {
      let sent = await send("thread");
      // Refused before the model ran. The full conversation always works.
      for (let action = null; threadPlan && !sent.response.ok; sent = await send(action)) {
        const refusal = await threadRefusal(threadPlan, sent.response);
        if (!refusal) break;
        log?.info?.("THREAD", `${provider}/${model} | ${threadPlan.kind} refused (${refusal.reason}), sending the full conversation`);
        sent.response.body?.cancel?.().catch(() => {});
        action = refusal.action === action ? "plain" : refusal.action;
      }
      if (threadPlan && sent.response.ok) {
        if (threadPlan.kind === "continue") log?.info?.("THREAD", `${provider}/${model} | sent ${threadPlan.sent} of ${threadPlan.total} messages`);
        else if (threadPlan.reason) log?.info?.("THREAD", `${provider}/${model} | sent all ${threadPlan.total} messages: ${threadPlan.reason}`);
        sent.response = followThread(threadPlan, sent.response);
      }
      return sent;
    };
    let result = await dispatch();
    // Fast mode has limits of its own: a refusal must not lock the account.
    if (!result.response.ok && fast && await isFastModeRefusal(result.response)) {
      const refusal = result.response;
      dropFastMode(translatedBody);
      fast = false;
      result = await dispatch();
      if (result.response.ok) {
        const { message } = await parseUpstreamError(refusal);
        const pauseMs = pauseFastMode(connectionId, translatedBody.model, refusal, message);
        log?.warn?.("FAST", `${provider}/${model} refused fast mode (${refusal.status}: ${message.slice(0, 160)}), standard speed for ${Math.round(pauseMs / 60000)} min`);
      } else {
        refusal.body?.cancel?.().catch(() => {});
      }
    }
    if (fast && sessionHandle.id) sessionHandle.speed = "fast";
    providerResponse = result.response;
    providerUrl = result.url;
    providerHeaders = result.headers;
    finalBody = result.transformedBody;
    providerResponseFormat = result.responseFormat || targetFormat;
    const renamedToolNames = takeRenamedToolNames(translatedBody);
    if (renamedToolNames?.size) {
      toolNameMap = new Map([...(toolNameMap || []), ...renamedToolNames]);
    }
    reqLogger.logTargetRequest(providerUrl, providerHeaders, finalBody);
  } catch (error) {
    releaseSlot(true);
    sessionHandle.end({ ok: false });
    appendRequestLog({ model, provider, connectionId, status: `FAILED ${error.name === "AbortError" ? 499 : HTTP_STATUS.BAD_GATEWAY}` }).catch(() => { });
    saveRequestDetail(buildRequestDetail({
      provider, model, connectionId, requestedModel: originalModel, clientTool, clientIp: extractClientIp(clientRawRequest?.headers),
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: translatedBody || null,
      response: { error: error.message || String(error), status: error.name === "AbortError" ? 499 : 502, thinking: null },
      pxpipe: pxpipeSummary,
      status: "error"
    })).catch(() => { });

    if (error.name === "AbortError") {
      streamController.handleError(error);
      return createErrorResult(499, "Request aborted");
    }
    cls?.observe(null);
    recordFailure(HTTP_STATUS.BAD_GATEWAY, error.message || String(error));
    const errMsg = formatProviderError(error, provider, model, HTTP_STATUS.BAD_GATEWAY);
    if (log?.errorLine) {
      log.errorLine(reqTag, "✗", `ERROR 502 · ${provider}/${model} · ${Date.now() - requestStartTime}ms\n    ${errMsg}${error.stack ? `\n    ${error.stack}` : ""}`);
    }
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, errMsg);
  }

  // Handle 401/403 - try token refresh (skip for noAuth providers)
  if (!executor.noAuth && (providerResponse.status === HTTP_STATUS.UNAUTHORIZED || providerResponse.status === HTTP_STATUS.FORBIDDEN)) {
    try {
      // Another path (quota ping, a concurrent request) may have rotated the
      // tokens into the DB while this request was in flight. Those tokens are
      // valid right now, so prefer them over spending a refresh token. The
      // access token that just failed is the one in `credentials` at request
      // time; a different DB access token means a refresh already happened.
      const failedAccessToken = credentials?.accessToken;
      let dbCredentials = null;
      try {
        dbCredentials = reloadCredentials ? await reloadCredentials() : null;
      } catch { dbCredentials = null; }
      const dbHasNewerTokens = Boolean(
        dbCredentials?.accessToken
        && dbCredentials.accessToken !== failedAccessToken
      );

      if (dbHasNewerTokens) {
        Object.assign(credentials, {
          accessToken: dbCredentials.accessToken,
          ...(dbCredentials.refreshToken ? { refreshToken: dbCredentials.refreshToken } : {}),
          ...(dbCredentials.apiKey ? { apiKey: dbCredentials.apiKey } : {}),
          ...(dbCredentials.idToken ? { idToken: dbCredentials.idToken } : {}),
          ...(dbCredentials.expiresAt ? { expiresAt: dbCredentials.expiresAt } : {}),
          ...(dbCredentials.lastRefreshAt ? { lastRefreshAt: dbCredentials.lastRefreshAt } : {}),
        });
        if (log?.line) log.line(reqTag, "🔑", `TOKEN RELOADED FROM DB · ${provider}/${model}`);
      } else {
        // Refresh with the newest refresh token we know: the DB row wins over
        // the in-memory snapshot (which may already be spent). Mutate
        // credentials after each successful refresh: rotating refresh_token
        // providers issue a new RT on every refresh; without this,
        // refreshWithRetry's 2nd/3rd attempt reuses the consumed RT and
        // refreshWithRetry stops at the first invalid_grant instead of
        // resending it.
        if (dbCredentials?.refreshToken) credentials.refreshToken = dbCredentials.refreshToken;

        const newCredentials = await refreshWithRetry(async () => {
          // Before every attempt after the first, re-read the DB: if another
          // path rotated the tokens, use those instead of retrying.
          if (reloadCredentials) {
            try {
              const fresh = await reloadCredentials();
              if (fresh?.accessToken && fresh.accessToken !== failedAccessToken && fresh.accessToken !== credentials.accessToken) {
                credentials.accessToken = fresh.accessToken;
                if (fresh.refreshToken) credentials.refreshToken = fresh.refreshToken;
                return { accessToken: fresh.accessToken, refreshToken: fresh.refreshToken || credentials.refreshToken };
              }
              if (fresh?.refreshToken && fresh.refreshToken !== credentials.refreshToken) {
                credentials.refreshToken = fresh.refreshToken;
              }
            } catch { /* keep the in-memory snapshot */ }
          }
          const result = await executor.refreshCredentials(credentials, log);
          if (result?.refreshToken && result.refreshToken !== credentials.refreshToken) {
            if (result.accessToken) credentials.accessToken = result.accessToken;
            credentials.refreshToken = result.refreshToken;
          }
          return result;
        }, 3, log);

        if (newCredentials?.accessToken || newCredentials?.copilotToken) {
          if (log?.line) log.line(reqTag, "🔑", `TOKEN REFRESHED · ${provider}/${model}`);
          Object.assign(credentials, newCredentials);
          if (onCredentialsRefreshed) {
            try { await onCredentialsRefreshed(newCredentials); } catch (e) { log?.warn?.("TOKEN", `onCredentialsRefreshed failed: ${e.message}`); }
          }
        } else {
          log?.warn?.("TOKEN", `${provider.toUpperCase()} | refresh failed`);
        }
      }

      // Retry once with the (reloaded or refreshed) credentials. A 401 from
      // the retry keeps the original error outcome below.
      if (credentials?.accessToken && credentials.accessToken !== failedAccessToken) {
        try {
          const retryResult = await executor.execute({
            model,
            body: translatedBody,
            // Same mode as the first call: the body already says stream for Claude.
            stream: upstreamStream,
            credentials,
            providerSessionId: sessionSeed,
            clientTool,
            signal: streamController.signal,
            log,
            proxyOptions,
            providerOverrides,
            clsHeaders: cls?.headers,
          });
          if (retryResult.response.ok) {
            providerResponse = retryResult.response;
            providerUrl = retryResult.url;
            providerResponseFormat = retryResult.responseFormat || targetFormat;
          }
        } catch { log?.warn?.("TOKEN", `${provider.toUpperCase()} | retry after refresh failed`); }
      }
    } catch (e) {
      log?.warn?.("TOKEN", `${provider.toUpperCase()} | refresh threw: ${e.message}`);
    }
  }

  cls?.observe(providerResponse);

  // Provider returned error
  if (!providerResponse.ok) {
    releaseSlot(true);
    streamController.handleComplete();
    sessionHandle.end({ ok: false });
    const { statusCode, message, resetsAtMs, lockScope } = await parseUpstreamError(providerResponse, executor);
    // A full plan with another account behind it is normal overflow, not a failure.
    if (!(credentials?.noSlotWait && isSlotsBusy(statusCode, message))) {
      recordFailure(statusCode, describeUpstreamError(message, statusCode, providerResponse.headers));
    }
    appendRequestLog({ model, provider, connectionId, status: `FAILED ${statusCode}` }).catch(() => { });
    saveRequestDetail(buildRequestDetail({
      provider, model, connectionId, requestedModel: originalModel, clientTool, clientIp: extractClientIp(clientRawRequest?.headers),
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: finalBody || translatedBody || null,
      response: { error: message, status: statusCode, thinking: null },
      pxpipe: pxpipeSummary,
      status: "error"
    })).catch(() => { });

    const errMsg = formatProviderError(new Error(message), provider, model, statusCode);
    if (log?.errorLine) {
      const urlStr = providerUrl ? `\n    URL: ${providerUrl}` : "";
      log.errorLine(reqTag, "✗", `ERROR ${statusCode} · ${provider}/${model} · ${Date.now() - requestStartTime}ms${urlStr}\n    ${errMsg}`);
    }
    reqLogger.logError(new Error(message), finalBody || translatedBody);
    return createErrorResult(statusCode, errMsg, resetsAtMs, upstreamResponseHeaders(providerResponse.headers), lockScope);
  }

  // The request that may be repeated shortly before its cache entry expires.
  if (!probe && sessionHandle.id) {
    const settleKeepAlive = captureKeepAlive({
      sessionId: sessionHandle.id, conversationId: prefixInfo?.conversationId, provider, model, connectionId,
      apiKey, apiKeyId: liveSession?.apiKeyId, apiKeyName: liveSession?.apiKeyName, clientTool,
      rawHeaders: clientRawRequest?.headers, url: providerUrl, body: finalBody || translatedBody, dispatchAt: requestStartTime,
    });
    if (settleKeepAlive) sessionHandle.onUsage = settleKeepAlive;
  }

  // Non-streaming paths only see the complete answer: headers arriving here is
  // the earliest provider byte they can report. Streams set it on their first chunk.
  if (!stream) sessionHandle.firstByte();
  const sharedCtx = { provider, model, body, stream, translatedBody, finalBody, requestStartTime, connectionId, apiKey, clientIp: extractClientIp(clientRawRequest?.headers), clientRawRequest, onRequestSuccess, requestedModel: originalModel, clientTool, pxpipe: pxpipeSummary, savings, reqTag, log, sessionHandle, speed: fast ? "fast" : null };
  const appendLog = (extra) => appendRequestLog({ model, provider, connectionId, ...extra }).catch(() => { });
  // Non-streaming handlers call trackDone before they read the body. The slot stays
  // held until the body is read; handleComplete below releases it (onSettled).
  const trackDone = () => {};
  const failNonStream = (error) => {
    releaseSlot(true);
    recordFailure(HTTP_STATUS.BAD_GATEWAY, error?.message || String(error));
    sessionHandle.end({ ok: false });
    throw error;
  };

  // Provider forced streaming but client wants JSON. The Responses wire always
  // streams upstream (openaiToOpenAIResponsesRequest pins stream:true), so a
  // non-stream OpenAI/native client behind a Responses upstream must also take
  // this path — handleForcedSSEToJson returns null when the body is not SSE.
  if (!clientRequestedStreaming && (providerRequiresStreaming || providerResponseFormat === FORMATS.OPENAI_RESPONSES)) {
    const result = await handleForcedSSEToJson({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, customToolNames, toolNameMap, trackDone, appendLog }).catch(failNonStream);
    if (result) {
      if (result.success === false) recordFailure(result.status || HTTP_STATUS.BAD_GATEWAY, result.error);
      streamController.handleComplete();
      sessionHandle.end({ ok: result.success !== false });
      return result;
    }
  }

  // True non-streaming response (Claude: the upstream call streamed, see upstreamStream)
  if (!stream) {
    const result = await handleNonStreamingResponse({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, reqLogger, toolNameMap, customToolNames, trackDone, appendLog }).catch(failNonStream);
    if (result?.success === false) recordFailure(result.status || HTTP_STATUS.BAD_GATEWAY, result.error);
    streamController.handleComplete();
    sessionHandle.end({ ok: result?.success !== false });
    return result;
  }

  // Streaming response: the session ends when the stream reports its usage
  // (onStreamComplete), or via the stream controller on error or disconnect.
  const { onStreamComplete, streamDetailId } = buildOnStreamComplete({ ...sharedCtx });
  return handleStreamingResponse({ ...sharedCtx, recovery: !!liveSession?.recovery, providerResponse, sourceFormat, targetFormat: providerResponseFormat, userAgent, reqLogger, toolNameMap, customToolNames, streamController, onStreamComplete, streamDetailId, credentials, onStreamReady: (finalize) => { finalizeInterrupted = finalize; } });
}

export function isTokenExpiringSoon(expiresAt, bufferMs = 5 * 60 * 1000) {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() - Date.now() < bufferMs;
}
