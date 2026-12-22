import { BaseExecutor } from "./base.js";
import { CODEX_DEFAULT_INSTRUCTIONS } from "../config/codexInstructions.js";
import { PROVIDERS } from "../config/providers.js";
import {
  refreshProviderCredentials,
  shouldRefreshCredentials,
} from "../services/oauthCredentialManager.js";
import { normalizeResponsesInput } from "../translator/formats/responsesApi.js";
import { openaiToOpenAIResponsesRequest } from "../translator/request/openai-responses.js";
import { fetchImageAsBase64 } from "../translator/concerns/image.js";
import { getModelUpstreamId, getProviderModels } from "../config/providerModels.js";
import { getThinkingLevels } from "../providers/thinkingLevels.js";
import { DEFAULT_RETRY_CONFIG, HTTP_STATUS, resolveRetryEntry } from "../config/runtimeConfig.js";
import { dbg } from "../utils/debugLog.js";
import { resolveSessionId } from "../utils/sessionManager.js";
import { stripCodexUnsupportedPatterns } from "../utils/codexToolSchema.js";

// Type codes that uniquely identify an upstream overload (safe to scan anywhere).
const CODEX_SSE_OVERLOAD_CODES = ["server_is_overloaded", "service_unavailable_error"];
// Human copy only counts inside `event: error` so model output can't false-positive.
const CODEX_SSE_OVERLOAD_COPY = [
  "servers are overloaded",
  "server is currently overloaded",
  "server is overloaded",
  "currently overloaded",
  "overloaded",
];
const CODEX_SSE_CONTEXT_LIMIT_COPY = [
  "exceeds the context window",
  "context_length_exceeded",
  "maximum context length",
  "context length exceeded",
  "context length exceeds",
  "input is too long",
  "prompt is too long",
  "input exceeds",
];
const CODEX_SSE_HEALTHY_MARKERS = [
  "response.output_text.delta",
  "response.output_item.added",
  "response.content_part.added",
  "response.function_call_arguments.delta",
  "response.reasoning_summary_text.delta",
];
const CODEX_SSE_ERROR_EVENT = /(?:^|\n)event:\s*error\b/i;

export function matchCodexSseOverloaded(text) {
  if (!text) return null;
  const lower = text.toLowerCase();
  const codeHit = CODEX_SSE_OVERLOAD_CODES.find((p) => lower.includes(p));
  if (codeHit) return codeHit;
  if (!CODEX_SSE_ERROR_EVENT.test(text)) return null;
  return CODEX_SSE_OVERLOAD_COPY.find((p) => lower.includes(p)) || "event: error";
}

export function buildCodexOverloadedResponse(matched = "server_is_overloaded") {
  const body = {
    error: {
      message: "The server is currently overloaded. Please try again later.",
      type: "server_error",
      code: matched || "server_is_overloaded",
    },
  };
  return new Response(JSON.stringify(body), {
    status: 503,
    statusText: "Service Unavailable",
    headers: { "Content-Type": "application/json" },
  });
}

// SSE error patterns inside 200-OK bodies. Some retry same account first; capacity rotates accounts.
const CODEX_SSE_RETRY_PATTERNS = ["server_is_overloaded", "service_unavailable_error"];
const CODEX_SSE_ACCOUNT_FALLBACK_PATTERNS = ["selected model is at capacity", "model_at_capacity"];
const CODEX_SSE_USER_OUTPUT_PATTERNS = [
  "event: response.output_text.delta",
  "event: response.function_call_arguments.delta",
  '"type":"response.output_text.delta"',
  '"type":"response.function_call_arguments.delta"',
];
const CODEX_SSE_PEEK_BYTES = 256 * 1024;
const CODEX_MODEL_CAPACITY_MESSAGE = "Selected model is at capacity. Please try a different model.";
function isCodexResponsesLiteModel(model) {
  const baseId = String(model || "").replace(/\([^()]+\)\s*$/, "");
  return getProviderModels("cx").some((entry) => entry.id === baseId && entry.responsesLite === true);
}

// Server-generated item id prefixes that Codex /responses cannot resolve when store=false
const SERVER_ID_PATTERN = /^(rs|fc|resp|msg)_/;

// Hosted tool types that Codex/OpenAI Responses executes server-side
const CODEX_HOSTED_TOOL_TYPES = new Set([
  "image_generation", "web_search", "web_search_preview", "file_search",
  "computer", "computer_use_preview", "code_interpreter", "mcp", "local_shell",
  "tool_search"
]);

// Responses-native freeform tools carry a name plus format payload and must pass through intact.
const CODEX_PASSTHROUGH_TOOL_TYPES = new Set(["custom"]);

// Allowlist of fields accepted by Codex Responses API — anything else is stripped
const RESPONSES_API_ALLOWLIST = new Set([
  "model", "input", "instructions", "tools", "tool_choice", "stream", "store",
  "reasoning", "service_tier", "include", "prompt_cache_key", "client_metadata",
  "text", "parallel_tool_calls"
]);

function chatMessageText(msg) {
  if (!msg) return "";
  const content = msg.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") return part;
      return part?.text || part?.content || "";
    }).filter(Boolean).join("\n");
  }
  if (content && typeof content === "object") return content.text || content.content || "";
  return "";
}

function lastUserTextFromChatMessages(messages) {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role !== "user") continue;
    const text = chatMessageText(messages[i]).trim();
    if (text && text !== "...") return text;
  }
  return "";
}

function isPlaceholderCodexInput(input) {
  if (!Array.isArray(input) || input.length === 0) return true;
  if (input.length !== 1) return false;
  const content = input[0]?.content;
  const text = Array.isArray(content)
    ? content.map((part) => part?.text || "").join("")
    : (typeof content === "string" ? content : "");
  const trimmed = String(text || "").trim();
  return !trimmed || trimmed === "...";
}

// Convert role=system → role=developer in body.input (keeps content in cacheable prefix)
function convertSystemToDeveloperRole(body) {
  if (!Array.isArray(body.input)) return;
  for (const item of body.input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const isSystemMsg = item.role === "system" && (!item.type || item.type === "message");
    if (isSystemMsg) item.role = "developer";
  }
}

// Strip server-generated item IDs (rs_/fc_/resp_/msg_) from input — avoids 404 with store=false
function stripStoredItemReferences(body, preserveLitePrefix = false) {
  if (!Array.isArray(body.input)) return;
  body.input = body.input.filter((item) => {
    if (typeof item === "string" && SERVER_ID_PATTERN.test(item)) return false;
    if (item && typeof item === "object" && !Array.isArray(item)) {
      if (item.type === "item_reference") return false;
      if (typeof item.id === "string" && SERVER_ID_PATTERN.test(item.id)
        && !(preserveLitePrefix && item.role === "developer" && item.id.startsWith("msg_"))) delete item.id;
    }
    return true;
  });
}

// Flatten Chat-Completions tool shape into Responses flat format + filter unsupported tools
function normalizeCodexTools(body) {
  if (!Array.isArray(body.tools)) return;
  const validNames = new Set();
  // Codex's schema validator has no Unicode property escapes; a `pattern`
  // carrying `\p{...}` 400s the whole request on every account (#3922).
  const patternStats = { removed: 0 };
  body.tools = body.tools.filter((tool) => {
    if (!tool || typeof tool !== "object" || Array.isArray(tool)) return false;
    const type = typeof tool.type === "string" ? tool.type : "";
    if (type === "namespace") {
      if (Array.isArray(tool.tools)) {
        for (const st of tool.tools) {
          const n = typeof st?.name === "string" ? st.name.trim().slice(0, 128) : "";
          if (n) validNames.add(n);
          if (st?.parameters && typeof st.parameters === "object") {
            st.parameters = stripCodexUnsupportedPatterns(st.parameters, patternStats);
          }
        }
      }
      return true;
    }
    if (type !== "function") {
      if (CODEX_PASSTHROUGH_TOOL_TYPES.has(type)) return true;
      if (!type || tool.function || typeof tool.name === "string") return false;
      return CODEX_HOSTED_TOOL_TYPES.has(type);
    }
    const fn = tool.function && typeof tool.function === "object" && !Array.isArray(tool.function) ? tool.function : null;
    const rawName = typeof tool.name === "string" ? tool.name : (typeof fn?.name === "string" ? fn.name : "");
    const name = rawName.trim();
    if (!name) return false;
    const description = typeof tool.description === "string" ? tool.description : (typeof fn?.description === "string" ? fn.description : "");
    const parameters = (tool.parameters && typeof tool.parameters === "object" && !Array.isArray(tool.parameters))
      ? tool.parameters
      : (fn?.parameters && typeof fn.parameters === "object" && !Array.isArray(fn.parameters) ? fn.parameters : { type: "object", properties: {} });
    const strict = typeof tool.strict === "boolean" ? tool.strict : fn?.strict;
    for (const k of Object.keys(tool)) delete tool[k];
    tool.type = "function";
    tool.name = name.slice(0, 128);
    if (description) tool.description = description;
    tool.parameters = stripCodexUnsupportedPatterns(parameters, patternStats);
    if (typeof strict === "boolean") tool.strict = strict;
    validNames.add(name);
    return true;
  });
  if (patternStats.removed > 0) {
    dbg("CODEX", `stripped ${patternStats.removed} unsupported tool schema pattern(s)`);
  }
  // Drop tool_choice if it references an unknown function name
  if (body.tool_choice && typeof body.tool_choice === "object" && !Array.isArray(body.tool_choice)) {
    if (body.tool_choice.type === "function") {
      const n = typeof body.tool_choice.name === "string" ? body.tool_choice.name.trim() : "";
      if (!n || !validNames.has(n)) delete body.tool_choice;
    }
  }
}

// Resolve prompt-cache session id: client session → assistant-text-hash → workspaceId → connection
function resolveCacheSessionId(body, credentials) {
  return resolveSessionId({
    headers: credentials?.rawHeaders,
    body,
    connectionId: credentials?.connectionId,
    workspaceId: credentials?.providerSpecificData?.workspaceId,
    scope: "codex"
  });
}

function normalizeReasoningEffort(model, value) {
  const supportedLevels = getThinkingLevels("codex", model);
  if (supportedLevels?.includes(value)) return value;
  if (isCodexResponsesLiteModel(model) && (value === "none" || value === "minimal")) return "low";
  if (value === "ultra" && supportedLevels?.includes("max")) return "max";
  if (value === "max" || value === "ultra") return "xhigh";
  return value;
}

function findNestedMessage(value, depth = 0) {
  if (!value || depth > 6 || typeof value === "string") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNestedMessage(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  if (typeof value.message === "string" && value.message.trim()) return value.message;
  if (typeof value.error?.message === "string" && value.error.message.trim()) return value.error.message;
  if (typeof value.response?.error?.message === "string" && value.response.error.message.trim()) return value.response.error.message;
  for (const child of Object.values(value)) {
    const found = findNestedMessage(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function extractSseErrorMessage(text, fallback) {
  const exact = text?.match(/Selected model is at capacity\. Please try a different model\./i)?.[0];
  if (exact) return exact;

  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const message = findNestedMessage(JSON.parse(data));
      if (message) return message;
    } catch {
      // Ignore non-JSON SSE data lines.
    }
  }

  return fallback ?? CODEX_MODEL_CAPACITY_MESSAGE;
}

function codexSseErrorResponse(status, message, code = null) {
  return new Response(JSON.stringify({
    error: {
      message,
      type: status >= 500 ? "server_error" : "invalid_request_error",
      code: code || (status === HTTP_STATUS.SERVICE_UNAVAILABLE ? "service_unavailable" : "upstream_error"),
    }
  }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Codex Executor - handles OpenAI Codex API (Responses API format)
 * Automatically injects default instructions if missing
 */
export class CodexExecutor extends BaseExecutor {
  constructor() {
    super("codex", PROVIDERS.codex);
    this._currentSessionId = null;
  }

  /**
   * Override headers to add codex-specific identity headers.
   * transformRequest runs BEFORE buildHeaders, sets this._currentSessionId.
   */
  buildHeaders(credentials, stream = true, _url = null, model = null, body = null) {
    const headers = super.buildHeaders(credentials, stream);
    if (isCodexResponsesLiteModel(model && getModelUpstreamId("cx", model)) && !body?.tools?.some?.(tool => tool?.type === "web_search")) {
      headers["x-openai-internal-codex-responses-lite"] = "true";
    }
    headers["session_id"] = this._currentSessionId || credentials?.connectionId || "default";
    // Identify client type to Codex backend (matches official codex CLI)
    if (!headers["originator"]) headers["originator"] = "codex_cli_rs";
    // Account/workspace binding header — required when multiple Codex accounts
    // are configured. OAuth import stores ChatGPT account ID as chatgptAccountId;
    // older/custom rows may use workspaceId/accountId. Prefer explicit workspaceId
    // but fall back to chatgptAccountId so requests don't cross-bind to the wrong
    // OpenAI account and surface as token_invalid after adding another account.
    const accountId =
      credentials?.providerSpecificData?.workspaceId ||
      credentials?.providerSpecificData?.chatgptAccountId ||
      credentials?.providerSpecificData?.accountId;
    if (typeof accountId === "string" && accountId && !headers["ChatGPT-Account-ID"]) {
      headers["ChatGPT-Account-ID"] = accountId;
    }
    return headers;
  }

  buildUrl(model, stream, urlIndex = 0, credentials = null) {
    const base = super.buildUrl(model, stream, urlIndex, credentials);
    return this._isCompact ? `${base}/compact` : base;
  }

  async refreshCredentials(credentials, log) {
    if (!credentials?.refreshToken) return null;
    return refreshProviderCredentials("codex", credentials, log);
  }

  needsRefresh(credentials) {
    return shouldRefreshCredentials("codex", credentials);
  }

  /**
   * Prefetch remote image URLs and inline them as base64 data URIs.
   * Runs before execute() because Codex backend cannot fetch remote images.
   * Mutates body.input in place.
   */
  async prefetchImages(body) {
    if (!Array.isArray(body?.input)) return;
    for (const item of body.input) {
      if (!Array.isArray(item.content)) continue;
      const pending = item.content.map(async (c) => {
        if (c.type !== "image_url") return c;
        const url = typeof c.image_url === "string" ? c.image_url : c.image_url?.url;
        const detail = c.image_url?.detail || "auto";
        if (!url) return c;
        if (url.startsWith("data:")) return { type: "input_image", image_url: url, detail };
        const fetched = await fetchImageAsBase64(url, { timeoutMs: 15000 });
        return { type: "input_image", image_url: fetched?.url || url, detail };
      });
      item.content = await Promise.all(pending);
    }
  }

  async execute(args) {
    const imgCount = Array.isArray(args.body?.input) ? args.body.input.reduce((n, it) => n + (Array.isArray(it.content) ? it.content.filter(c => c.type === "image_url").length : 0), 0) : 0;
    const inputLen = Array.isArray(args.body?.input) ? args.body.input.length : 0;
    dbg("CODEX", `execute start | inputItems=${inputLen} | images=${imgCount} | sessionId=${this._currentSessionId || "pending"}`);
    if (imgCount > 0) {
      const t0 = Date.now();
      await this.prefetchImages(args.body);
      dbg("CODEX", `prefetchImages done | ${Date.now() - t0}ms`);
    } else {
      await this.prefetchImages(args.body);
    }

    // Retry loop for SSE-level overloaded errors (200 OK body contains event: error)
    // Reuses 503 retry config — same semantic: upstream temporarily unavailable
    const retryConfig = { ...DEFAULT_RETRY_CONFIG, ...this.config.retry };
    const { attempts, delayMs } = resolveRetryEntry(retryConfig[503]);
    let attempt = 0;
    while (true) {
      const result = await super.execute(args);
      const peek = await this._peekSseTransientError(result.response);
      if (!peek.matched) {
        // Replace body with re-assembled stream (prefix bytes already read + rest)
        if (peek.replacementBody) {
          result.response = new Response(peek.replacementBody, {
            status: result.response.status,
            statusText: result.response.statusText,
            headers: result.response.headers,
          });
        }
        return result;
      }
      if (peek.accountFallback) {
        args.log?.warn?.("RETRY", `CODEX | SSE account fallback "${peek.message}"`);
        result.response = codexSseErrorResponse(HTTP_STATUS.SERVICE_UNAVAILABLE, peek.message || CODEX_MODEL_CAPACITY_MESSAGE);
        return result;
      }
      if (peek.contextLimit) {
        args.log?.warn?.("RETRY", `CODEX | SSE context limit "${peek.message}" - returning 400 without retry`);
        result.response = codexSseErrorResponse(HTTP_STATUS.BAD_REQUEST, peek.message, "context_length_exceeded");
        return result;
      }
      if (attempt >= attempts) {
        args.log?.warn?.("RETRY", `CODEX | SSE overloaded "${peek.matched}" (${String(peek.message || "").slice(0, 200)}) - retries exhausted (${attempt}/${attempts}), returning 503 for account/combo fallback`);
        try { await result.response.body?.cancel?.(); } catch { /* noop */ }
        // Must NOT return HTTP 200 with the error event — combo treats result.ok
        // as success and the client sees "servers overloaded".
        result.response = buildCodexOverloadedResponse(peek.matched);
        return result;
      }
      attempt++;
      args.log?.debug?.("RETRY", `CODEX | SSE "${peek.matched}" retry ${attempt}/${attempts} after ${delayMs / 1000}s`);
      dbg("CODEX", `SSE overloaded "${peek.matched}" → retry ${attempt}/${attempts} in ${delayMs}ms`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }

  // Legacy name kept for callers/tests written against the fork.
  async _peekSseOverloaded(response) {
    return this._peekSseTransientError(response);
  }

  // Peek first N bytes of SSE body to detect upstream transient errors.
  // Returns { matched: string|null, message: string|null, accountFallback: boolean, replacementBody: ReadableStream|null }.
  // Caller must use replacementBody when no error matched (original body has been read).
  async _peekSseTransientError(response) {
    if (!response || !response.ok || !response.body) return { matched: null, message: null, accountFallback: false, replacementBody: null };

    // Hold the reader for the full lifecycle. Releasing then re-acquiring on
    // node:undici occasionally drops the resume offset, which surfaces as
    // missing characters mid-stream (the "Bac Sek P L" symptom). Keeping a
    // single reader and feeding chunks through one ReadableStream avoids that.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const prefixChunks = [];
    let peekText = "";
    let matched = null;
    let peekDone = false;
    let accountFallback = false;

    try {
      while (peekText.length < CODEX_SSE_PEEK_BYTES) {
        const { done, value } = await reader.read();
        if (done) { peekDone = true; break; }
        prefixChunks.push(value);
        peekText += decoder.decode(value, { stream: true });
        const lowerText = peekText.toLowerCase();
        const accountHit = CODEX_SSE_ACCOUNT_FALLBACK_PATTERNS.find((p) => lowerText.includes(p));
        if (accountHit) { matched = accountHit; accountFallback = true; break; }
        const retryHit = CODEX_SSE_RETRY_PATTERNS.find((p) => lowerText.includes(p));
        if (retryHit) { matched = retryHit; break; }
        if (matchCodexSseOverloaded(peekText)) {
          // An `event: error` was seen. Its data line can arrive in the next
          // chunk and decides whether this is a real overload or a request-side
          // rejection (e.g. the context window was exceeded). Wait for the
          // message before classifying, so a context overflow is not retried
          // as an overload and does not lock the account.
          if (extractSseErrorMessage(peekText, "")) { matched = matchCodexSseOverloaded(peekText); break; }
        }
        // Real tokens started — stop peeking so we don't stall TTFT.
        if (CODEX_SSE_HEALTHY_MARKERS.some((m) => peekText.includes(m))) break;
        if (CODEX_SSE_USER_OUTPUT_PATTERNS.some((p) => lowerText.includes(p))) break;
      }
    } catch (error) {
      dbg("CODEX", `peek read error: ${error.message}`);
      peekDone = true;
    }

    if (!matched && CODEX_SSE_ERROR_EVENT.test(peekText)) {
      const lateHit = CODEX_SSE_RETRY_PATTERNS.find((p) => peekText.toLowerCase().includes(p)) || matchCodexSseOverloaded(peekText);
      if (lateHit) matched = lateHit;
    }

    if (matched) {
      try { await reader.cancel(); } catch { /* noop */ }
      const message = extractSseErrorMessage(peekText, matched);
      const contextLimit = !accountFallback
        && CODEX_SSE_CONTEXT_LIMIT_COPY.some((p) => String(message || "").toLowerCase().includes(p));
      if (matched === "event: error") {
        console.warn(`[CODEX-SSE] generic event: error | ${message}`);
      }
      return { matched, message, accountFallback, contextLimit, replacementBody: null };
    }

    const replacementBody = new ReadableStream({
      start(controller) {
        for (const chunk of prefixChunks) controller.enqueue(chunk);
        if (peekDone) controller.close();
      },
      async pull(controller) {
        if (peekDone) {
          controller.close();
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) {
            peekDone = true;
            controller.close();
            return;
          }
          controller.enqueue(value);
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel(reason) {
        peekDone = true;
        try { await reader.cancel(reason); } catch { /* noop */ }
      },
    });
    return { matched: null, message: null, accountFallback: false, replacementBody };
  }

  // Parse Codex usage_limit_reached to extract precise resetsAtMs; fallback to default otherwise
  parseError(response, bodyText) {
    if (response.status === 429 && bodyText) {
      try {
        const json = JSON.parse(bodyText);
        const err = json?.error;
        if (err?.type === "usage_limit_reached") {
          const now = Date.now();
          let resetsAtMs = null;
          if (typeof err.resets_at === "number" && err.resets_at > 0) {
            const ms = err.resets_at * 1000;
            if (ms > now) resetsAtMs = ms;
          }
          if (!resetsAtMs && typeof err.resets_in_seconds === "number" && err.resets_in_seconds > 0) {
            resetsAtMs = now + err.resets_in_seconds * 1000;
          }
          if (resetsAtMs) {
            return { status: 429, message: err.message || bodyText, resetsAtMs };
          }
        }
      } catch { /* fall through to default */ }
    }
    return super.parseError(response, bodyText);
  }

  /**
   * Transform request before sending - inject default instructions if missing.
   * Image fetching is handled separately in prefetchImages() so this stays sync.
   */
  transformRequest(model, body, stream, credentials) {
    this._isCompact = !!body._compact;
    delete body._compact;
    // Resolve conversation-stable session_id (priority: body → assistant-text → workspace → machine)
    this._currentSessionId = resolveCacheSessionId(body, credentials);
    // Convert string input to array format (Codex API requires input as array)
    const normalized = normalizeResponsesInput(body.input);
    if (normalized) body.input = normalized;
    const upstreamModel = getModelUpstreamId("cx", body.model || model);
    // Register hosted search before choosing transport; Lite cannot execute it.
    const autoWebSearch = body._autoCodexWebSearch === true;
    delete body._autoCodexWebSearch;
    if (autoWebSearch && !body.tools?.some?.(tool => tool?.type === "web_search")) {
      body.tools = [...(Array.isArray(body.tools) ? body.tools : []), { type: "web_search" }];
    }
    // Hosted search cannot run from a Lite input prefix. When switching to
    // regular Responses, move all prefixed tools without duplicating definitions.
    let convertedLitePrefix = false;
    if (isCodexResponsesLiteModel(upstreamModel) && Array.isArray(body.input)
      && (body.tools?.some?.(tool => tool?.type === "web_search")
        || body.input.some(item => item?.type === "additional_tools" && item.tools?.some?.(tool => tool?.type === "web_search")))) {
      const tools = Array.isArray(body.tools) ? [...body.tools] : [];
      const seen = new Set(tools.map(tool => `${tool?.type}:${tool?.name || tool?.function?.name || ""}`));
      for (const item of body.input) {
        if (item?.type !== "additional_tools" || !Array.isArray(item.tools)) continue;
        for (const tool of item.tools) {
          const name = `${tool?.type}:${tool?.name || tool?.function?.name || ""}`;
          if (!seen.has(name)) { tools.push(tool); seen.add(name); }
        }
      }
      body.tools = tools;
      convertedLitePrefix = body.input.some(item => item?.type === "additional_tools");
      body.input = body.input.filter(item => item?.type !== "additional_tools");
    }
    const responsesLite = isCodexResponsesLiteModel(upstreamModel)
      && !body.tools?.some?.(tool => tool?.type === "web_search");

    // Rebuild the full Responses `input` from chat `messages` when the user
    // turn was dropped. Using only the last user line nukes tool/history
    // context and Codex replies "How can I help you".
    if (isPlaceholderCodexInput(body.input) && Array.isArray(body.messages) && body.messages.length) {
      const converted = openaiToOpenAIResponsesRequest(model, body, true, credentials);
      if (Array.isArray(converted.input) && converted.input.length) {
        body.input = converted.input;
        if (converted.instructions) body.instructions = converted.instructions;
        if (converted.tools) body.tools = converted.tools;
      } else {
        const recovered = lastUserTextFromChatMessages(body.messages);
        if (recovered) {
          body.input = [{ type: "message", role: "user", content: [{ type: "input_text", text: recovered }] }];
        }
      }
    }

    // Ensure input is present and non-empty (Codex API rejects empty input)
    if (!body.input || (Array.isArray(body.input) && body.input.length === 0)) {
      body.input = [{ type: "message", role: "user", content: [{ type: "input_text", text: "..." }] }];
    }

    // Keep system prompts in body.input as role=developer so they stay in the cacheable prefix
    convertSystemToDeveloperRole(body);
    // Strip server-generated item IDs (rs_/fc_/resp_/msg_) — Codex /responses can't resolve when store=false
    stripStoredItemReferences(body, responsesLite);
    // Flatten function tools + drop unsupported types
    normalizeCodexTools(body);

    // Ensure streaming is enabled (Codex API requires it)
    body.stream = true;

    // If no instructions provided, inject default Codex instructions
    if (!responsesLite && !convertedLitePrefix && (!body.instructions || body.instructions.trim() === "")) {
      body.instructions = CODEX_DEFAULT_INSTRUCTIONS;
    }

    // Ensure store is false (Codex requirement)
    body.store = false;

    // Inject prompt_cache_key for stable Codex prompt caching
    if (!body.prompt_cache_key && this._currentSessionId) {
      body.prompt_cache_key = this._currentSessionId;
    }

    // Map virtual Codex review models to the upstream Codex model before suffix parsing.
    body.model = upstreamModel;

    if (responsesLite) {
      // Codex 0.155 carries tools and instructions as input prefix items.
      const input = Array.isArray(body.input) ? body.input : [body.input];
      const hasLitePrefix = input.some((item) => item?.type === "additional_tools");
      if (!hasLitePrefix) {
        const instructions = typeof body.instructions === "string" && body.instructions.trim()
          ? body.instructions : CODEX_DEFAULT_INSTRUCTIONS;
        const prefix = [{ type: "additional_tools", role: "developer", tools: Array.isArray(body.tools) ? body.tools : [] }];
        if (instructions) {
          prefix.push({ type: "message", role: "developer", content: [{ type: "input_text", text: instructions }] });
        }
        input.unshift(...prefix);
      }
      body.input = input;
      body.instructions = "";
      body.tools = null;
      body.tool_choice ||= "auto";
      body.parallel_tool_calls = false;
    } else {
      delete body.parallel_tool_calls;
    }

    // Extract thinking level from model name suffix
    // e.g., gpt-5.3-codex-high → high, gpt-5.3-codex → medium (default)
    const effortLevels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
    let modelEffort = null;
    for (const level of effortLevels) {
      if (body.model.endsWith(`-${level}`)) {
        modelEffort = level;
        // Strip suffix from model name for actual API call
        body.model = body.model.replace(`-${level}`, '');
        break;
      }
    }

    // Priority: explicit reasoning.effort > reasoning_effort param > model suffix > default (medium)
    const isAstra = /gpt-6-astra/i.test(String(body.model || model || ""));
    const ASTRA_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
    if (!body.reasoning) {
      let effort = body.reasoning_effort || modelEffort || ((responsesLite || isAstra) ? "medium" : "low");
      if (isAstra) {
        effort = ASTRA_EFFORTS.has(String(effort).toLowerCase()) ? String(effort).toLowerCase() : "medium";
      } else {
        effort = normalizeReasoningEffort(body.model, effort);
      }
      body.reasoning = (responsesLite || isAstra) ? { effort } : { effort, summary: "auto" };
    } else if (isAstra) {
      const effort = ASTRA_EFFORTS.has(String(body.reasoning.effort || "").toLowerCase())
        ? String(body.reasoning.effort).toLowerCase()
        : "medium";
      body.reasoning = { effort };
      delete body.include;
    } else {
      body.reasoning.effort = normalizeReasoningEffort(body.model, body.reasoning.effort);
      if (!responsesLite && !body.reasoning.summary) body.reasoning.summary = "auto";
    }
    if (responsesLite) body.reasoning.context = "all_turns";
    delete body.reasoning_effort;

    // Include reasoning encrypted content (required by Codex backend for reasoning models)
    if (!isAstra && body.reasoning && body.reasoning.effort && body.reasoning.effort !== 'none') {
      body.include = ["reasoning.encrypted_content"];
    }

    // Remove unsupported parameters for Codex API
    delete body.temperature;
    delete body.top_p;
    delete body.frequency_penalty;
    delete body.presence_penalty;
    delete body.logprobs;
    delete body.top_logprobs;
    delete body.n;
    delete body.seed;
    delete body.max_tokens;
    delete body.max_completion_tokens;
    delete body.max_output_tokens; // Responses API clients send this but Codex rejects it
    delete body.user; // Cursor sends this but Codex doesn't support it
    delete body.prompt_cache_retention; // Cursor sends this but Codex doesn't support it
    delete body.metadata; // Cursor sends this but Codex doesn't support it
    delete body.stream_options; // Cursor sends this but Codex doesn't support it
    delete body.safety_identifier; // Droid CLI sends this but Codex doesn't support it
    delete body.previous_response_id; // store=false → backend can't resolve previous resp; avoid 404

    if (body.service_tier === "fast") body.service_tier = "priority";
    if (body.service_tier && body.service_tier !== "priority") delete body.service_tier;

    // Final allowlist filter — strip any unknown field that could trigger upstream "routing_unsupported"
    for (const k of Object.keys(body)) {
      if (!RESPONSES_API_ALLOWLIST.has(k)) delete body[k];
    }

    return body;
  }
}
