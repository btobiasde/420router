import { getProviderConnections, validateApiKey, updateProviderConnection, getSettings, getProxyPools } from "@/lib/localDb";
import { errorResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { resolveConnectionProxyConfig, pickProxyPoolId } from "@/lib/network/connectionProxy";
import { formatRetryAfter, checkFallbackError, isModelLockActive, buildModelLockUpdate, getEarliestModelLockUntil, getExpectedResetAt, buildQuotaResetUpdate, isNonAccountError, isCapabilityError, isCreditExhausted, isSlotsBusy, spendLimitResetMs } from "open-sse/services/accountFallback.js";
import { CODEX_SESSION_WINDOW_MS, MAX_RATE_LIMIT_COOLDOWN_MS } from "open-sse/config/errorConfig.js";
import { resolveProviderId, FREE_PROVIDERS } from "@/shared/constants/providers.js";
import { getInFlightCount } from "@/lib/db/repos/usageRepo.js";
import { getAntigravityQuotaCache, getAntigravityModelQuota } from "./antigravityQuota.js";
import { evaluateUsageCap, getLiveClaudeUtilization, mergeClaudeUsage, USAGE_CAP_REACHED_ERROR } from "open-sse/services/usageCaps.js";
import { getCachedClaudeUsage } from "open-sse/services/usage/claude.js";
import { getScheduleState, scheduleBlock } from "@/lib/accountSchedule/state.js";
import * as log from "../utils/logger.js";

const hasSlotLimit = (connection) => Number(connection?.providerSpecificData?.maxAgents) > 0;

// Mutex to prevent race conditions during account selection
let selectionMutex = Promise.resolve();

function usageCapRateLimited(evaluations) {
  const expiries = evaluations
    .map((evaluation) => evaluation?.until)
    .filter((value) => typeof value === "number" && Number.isFinite(value));
  const earliest = expiries.length > 0 ? Math.min(...expiries) : null;
  const retryAfter = earliest ? new Date(earliest).toISOString() : null;
  return {
    allRateLimited: true,
    retryAfter,
    retryAfterHuman: formatRetryAfter(retryAfter),
    lastError: USAGE_CAP_REACHED_ERROR,
    lastErrorCode: null,
  };
}

const GITHUB_MONTHLY_USAGE_LIMIT = "you've reached your additional usage limit for your plan";

function githubMonthlyResetMs(status, errorText, provider) {
  if (resolveProviderId(provider) !== "github" || Number(status) !== 402) return null;
  if (!String(errorText || "").toLowerCase().includes(GITHUB_MONTHLY_USAGE_LIMIT)) return null;
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
}

/**
 * Get provider credentials from localDb
 * Filters out unavailable accounts and returns the selected account based on strategy
 * @param {string} provider - Provider name
 * @param {Set<string>|string|null} excludeConnectionIds - Connection ID(s) to exclude (for retry with next account)
 * @param {string|null} model - Model name for per-model rate limit filtering
 */
export async function getProviderCredentials(provider, excludeConnectionIds = null, model = null, options = {}) {
  // Normalize to Set for consistent handling
  const excludeSet = excludeConnectionIds instanceof Set
    ? excludeConnectionIds
    : (excludeConnectionIds ? new Set([excludeConnectionIds]) : new Set());
  const preferredConnectionId = options?.preferredConnectionId || null;
  const strictPreferred = !!options?.strictPreferred;
  const requestedModel = options?.requestedModel || model;
  // Acquire mutex to prevent race conditions
  const currentMutex = selectionMutex;
  let resolveMutex;
  selectionMutex = new Promise(resolve => { resolveMutex = resolve; });

  try {
    await currentMutex;

    // Resolve alias to provider ID (e.g., "kc" -> "kilocode")
    const providerId = resolveProviderId(provider);

    // Inject a virtual connection for no-auth free providers (with optional proxy pool from settings)
    if (FREE_PROVIDERS[providerId]?.noAuth) {
      const settings = await getSettings();
      const override = (settings.providerStrategies || {})[providerId] || {};
      const strategy = override.rotateStrategy || "none";
      let pickedId = override.proxyPoolId || null;
      if (strategy !== "none") {
        const allPools = await getProxyPools({ isActive: true });
        const poolIds = allPools.filter(p => p.proxyUrl).map(p => p.id);
        pickedId = pickProxyPoolId(poolIds, strategy, providerId);
      }
      const resolvedProxy = await resolveConnectionProxyConfig({ proxyPoolId: pickedId || "" });
      return {
        id: "noauth",
        connectionName: "Public",
        isActive: true,
        accessToken: "public",
        providerSpecificData: {
          connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
          connectionProxyUrl: resolvedProxy.connectionProxyUrl,
          connectionNoProxy: resolvedProxy.connectionNoProxy,
          connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
          vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
          strictProxy: resolvedProxy.strictProxy === true,
        },
      };
    }

    const allConnections = await getProviderConnections({ provider: providerId, isActive: true });
    // A combo step can name the accounts it may use. If they are gone the step has
    // no candidate; it never falls back to an account nobody chose.
    const activeConnections = options?.accounts?.length
      ? allConnections.filter((c) => options.accounts.includes(c.id))
      : allConnections;
    log.debug("AUTH", `${provider} | total connections: ${activeConnections.length}, excludeIds: ${excludeSet.size > 0 ? [...excludeSet].join(",") : "none"}, model: ${model || "any"}`);

    if (activeConnections.length === 0) {
      log.warn("AUTH", `No credentials for ${provider}`);
      return null;
    }

    // Usage hours come before every other rule: an account outside its hours is
    // not a candidate at all, so neither cap overflow nor a pin can reach it.
    const offHours = [];
    const connections = options?.ignoreSchedule ? activeConnections : activeConnections.filter((c) => {
      const schedule = getScheduleState(c);
      if (!schedule || schedule.open) return true;
      offHours.push({ connection: c, schedule });
      return false;
    });
    const pinnedOffHours = strictPreferred && offHours.find((entry) => entry.connection.id === preferredConnectionId);
    if (pinnedOffHours || connections.length === 0) {
      const block = scheduleBlock(pinnedOffHours ? [pinnedOffHours] : offHours);
      log.info("AUTH", `${provider} | ${block.lastError}`);
      return block;
    }

    // Antigravity quota cache is lazy: only populated after that account returns 409/429.
    const isAntigravity = providerId === "antigravity";
    const antigravityQuotaCache = isAntigravity && model ? getAntigravityQuotaCache() : null;
    const isClaude = providerId === "claude";
    const capEvaluations = new Map();
    const evaluateCapFor = (connection) => {
      if (!isClaude) return null;
      if (capEvaluations.has(connection.id)) return capEvaluations.get(connection.id);
      const caps = connection.providerSpecificData?.usageCaps;
      if (caps?.enabled !== true) {
        capEvaluations.set(connection.id, null);
        return null;
      }
      const cached = getCachedClaudeUsage(connection.accessToken);
      const usage = mergeClaudeUsage(getLiveClaudeUtilization(connection.id), cached?.quotas);
      const evaluation = evaluateUsageCap(caps, usage, Date.now());
      capEvaluations.set(connection.id, evaluation);
      return evaluation;
    };

    // Filter out model-locked, excluded, usage-capped, and Antigravity quota-exhausted connections.
    const baseAvailableConnections = connections.filter(c => {
      if (excludeSet.has(c.id)) return false;
      if (isModelLockActive(c, model)) return false;
      if (isClaude) {
        const capEvaluation = evaluateCapFor(c);
        if (capEvaluation?.capped) {
          const account = c.id?.slice(0, 8) || "unknown";
          const until = capEvaluation.until ? new Date(capEvaluation.until).toISOString() : "unknown reset";
          log.debug("AUTH", `${account} | CAP_SKIP ${capEvaluation.window} ${capEvaluation.utilization}% >= ${capEvaluation.cap}% until ${until}`);
          return false;
        }
      }
      const enabled = c.providerSpecificData?.enabledModels;
      if (providerId === "codex" && Array.isArray(enabled) && enabled.length && requestedModel && !enabled.includes(requestedModel)) return false;
      // Antigravity: skip if live quota exhausted for this model
      if (isAntigravity && model && antigravityQuotaCache) {
        const connQuotas = antigravityQuotaCache.get(c.id);
        const quota = getAntigravityModelQuota(connQuotas, model) || connQuotas?.[model];
        if (quota && quota.remainingPercentage <= 0 && quota.resetAt && new Date(quota.resetAt).getTime() > Date.now()) {
          const account = c.id?.slice(0, 8) || "unknown";
          log.info("AG_QUOTA", `${account} | CACHE_BLOCK ${model} — skip upstream until ${quota.resetAt}`);
          return false;
        }
      }
      return true;
    });

    // Filter out model-locked and excluded connections. Strict pinning is used
    // by Codex gateway account aliases, where silently switching identity would
    // break the user's mental model of "this session/account".
    let availableConnections = baseAvailableConnections;
    if (strictPreferred && preferredConnectionId) {
      const preferred = connections.find((c) => c.id === preferredConnectionId);
      if (!preferred) {
        log.warn("AUTH", `${provider} | pinned account not found: ${preferredConnectionId}`);
        return null;
      }
      if (excludeSet.has(preferred.id)) {
        log.warn("AUTH", `${provider} | pinned account excluded after failure: ${preferred.id?.slice(0, 8)}`);
        return null;
      }
      if (isModelLockActive(preferred, model)) {
        const retryAfter = getExpectedResetAt(preferred, model);
        return {
          allRateLimited: true,
          retryAfter,
          retryAfterHuman: formatRetryAfter(retryAfter),
          lastError: preferred.lastError || "Pinned account unavailable",
          lastErrorCode: preferred.errorCode || null,
        };
      }
      const preferredCap = evaluateCapFor(preferred);
      if (preferredCap?.capped && preferred.providerSpecificData?.usageCaps?.allowOverflow !== true) {
        log.debug("AUTH", `${provider} | pinned account over usage cap (${preferredCap.window} ${preferredCap.utilization}% >= ${preferredCap.cap}%)`);
        return usageCapRateLimited([preferredCap]);
      }
      availableConnections = [preferred];
    }

    // Every remaining account is over its usage cap: honor allowOverflow on
    // those accounts, otherwise report the earliest cap reset like a lock.
    if (availableConnections.length === 0 && isClaude) {
      const candidates = connections.filter((c) => !excludeSet.has(c.id));
      const hasLocked = candidates.some((c) => isModelLockActive(c, model));
      if (!hasLocked) {
        const capped = candidates
          .map((connection) => ({ connection, evaluation: evaluateCapFor(connection) }))
          .filter((entry) => entry.evaluation?.capped);
        if (capped.length > 0) {
          const overflow = capped.filter((entry) => entry.connection.providerSpecificData?.usageCaps?.allowOverflow === true);
          if (overflow.length > 0) {
            log.debug("AUTH", `${provider} | all remaining accounts over usage cap; using ${overflow.length} with allowOverflow`);
            availableConnections = overflow.map((entry) => entry.connection);
          } else {
            const result = usageCapRateLimited(capped.map((entry) => entry.evaluation));
            log.warn("AUTH", `${provider} | all remaining accounts over usage cap (${result.retryAfterHuman || "unknown reset"})`);
            return result;
          }
        }
      }
    }

    // ChatGPT-without-Codex accounts fail gpt-5.6-sol with a permanent 400.
    // After the lock expires they still carry lastError — skip them so a
    // working account is picked first instead of burning 2s of 400s per request.
    const capable = availableConnections.filter((c) => !isCapabilityError(c.lastError));
    if (capable.length > 0 && capable.length < availableConnections.length) {
      log.debug("AUTH", `${provider} | deprioritized ${availableConnections.length - capable.length} capability-blocked account(s) for ${model || "any"}`);
      availableConnections = capable;
    }

    // Accounts with a concurrency cap (providerSpecificData.maxAgents, e.g.
    // OpenScale plan keys with N agent slots): skip accounts whose slots are
    // already full while another account can take the request right now. When
    // every account is full the pool stays complete and the upstream queues it.
    let canOverflow = false;
    if (availableConnections.some(hasSlotLimit)) {
      const withFreeSlot = availableConnections.filter((c) => !hasSlotLimit(c)
        || getInFlightCount(c.id) < Number(c.providerSpecificData.maxAgents));
      if (withFreeSlot.length > 0) {
        availableConnections = withFreeSlot;
      } else if (options?.hasNextStep) {
        // The next combo step can serve the request now: do not queue for a slot here.
        const max = availableConnections.reduce((sum, c) => sum + Number(c.providerSpecificData.maxAgents), 0);
        const running = availableConnections.reduce((sum, c) => sum + getInFlightCount(c.id), 0);
        return { slotsFull: { running, max } };
      }
      canOverflow = withFreeSlot.length > 1 || options?.hasNextStep === true;
    }

    log.debug("AUTH", `${provider} | available: ${availableConnections.length}/${connections.length}`);
    connections.forEach(c => {
      const excluded = excludeSet.has(c.id);
      const locked = isModelLockActive(c, model);
      if (excluded || locked) {
        const lockUntil = getEarliestModelLockUntil(c);
        log.debug("AUTH", `  → ${c.id?.slice(0, 8)} | ${excluded ? "excluded" : ""} ${locked ? `modelLocked(${model}) until ${lockUntil}` : ""}`);
      }
    });

    if (availableConnections.length === 0) {
      // Find earliest persistent lock or lazy Antigravity quota-cache reset for retry timing.
      // The wait is the lock on THIS model (or the account-wide lock), not the
      // earliest lock of any model on the account: an account whose Opus lock
      // ends in 2 min is no help for a Fable request locked for 4 h.
      const lockedConns = connections.filter(c => isModelLockActive(c, model));
      const expiries = lockedConns.map(c => getExpectedResetAt(c, model)).filter(Boolean);
      if (isAntigravity && model && antigravityQuotaCache) {
        connections.forEach((c) => {
          const connQuotas = antigravityQuotaCache.get(c.id);
          const quota = getAntigravityModelQuota(connQuotas, model) || connQuotas?.[model];
          const resetAt = quota?.resetAt;
          if (resetAt && new Date(resetAt).getTime() > Date.now()) expiries.push(resetAt);
        });
      }
      const earliest = expiries.sort()[0] || null;
      const opensFirst = scheduleBlock(offHours);
      if (earliest && opensFirst && opensFirst.retryAfter < new Date(earliest).toISOString()) return opensFirst;
      if (earliest) {
        const earliestConn = lockedConns.find((c) => getExpectedResetAt(c, model) === earliest) || lockedConns[0];
        log.warn("AUTH", `${provider} | all ${connections.length} accounts locked for ${model || "all"} (${formatRetryAfter(earliest)}) | lastError=${earliestConn?.lastError?.slice(0, 50)}`);
        return {
          allRateLimited: true,
          retryAfter: earliest,
          retryAfterHuman: formatRetryAfter(earliest),
          lastError: earliestConn?.lastError || null,
          lastErrorCode: earliestConn?.errorCode || null
        };
      }
      log.warn("AUTH", `${provider} | all ${connections.length} accounts unavailable`);
      return null;
    }

    const settings = await getSettings();
    // Per-provider strategy overrides global setting
    const providerOverride = (settings.providerStrategies || {})[providerId] || {};
    const strategy = providerOverride.fallbackStrategy || settings.fallbackStrategy || "fill-first";

    let connection;
    // Pin to preferred connection if specified and available
    if (preferredConnectionId) {
      connection = availableConnections.find((c) => c.id === preferredConnectionId);
      if (connection) {
        log.info("AUTH", `${provider} | pinned to ${connection.id?.slice(0, 8)} (${connection.name || connection.email || "unnamed"})`);
      }
    }
    if (connection) {
      // skip strategy
    } else if (strictPreferred && preferredConnectionId) {
      log.warn("AUTH", `${provider} | pinned account unavailable: ${preferredConnectionId}`);
      return null;
    } else if (strategy === "round-robin") {
      const stickyLimit = providerOverride.stickyRoundRobinLimit || settings.stickyRoundRobinLimit || 3;

      // Sort by lastUsed (most recent first) to find current candidate
      const byRecency = [...availableConnections].sort((a, b) => {
        if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
        if (!a.lastUsedAt) return 1;
        if (!b.lastUsedAt) return -1;
        return new Date(b.lastUsedAt) - new Date(a.lastUsedAt);
      });

      const current = byRecency[0];
      const currentCount = current?.consecutiveUseCount || 0;

      if (current && current.lastUsedAt && currentCount < stickyLimit) {
        // Stay with current account
        connection = current;
        // Update lastUsedAt and increment count (await to ensure persistence)
        await updateProviderConnection(connection.id, {
          lastUsedAt: new Date().toISOString(),
          consecutiveUseCount: (connection.consecutiveUseCount || 0) + 1
        });
      } else {
        // Pick the least recently used (excluding current if possible)
        const sortedByOldest = [...availableConnections].sort((a, b) => {
          if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
          if (!a.lastUsedAt) return -1;
          if (!b.lastUsedAt) return 1;
          return new Date(a.lastUsedAt) - new Date(b.lastUsedAt);
        });

        connection = sortedByOldest[0];

        // Update lastUsedAt and reset count to 1 (await to ensure persistence)
        await updateProviderConnection(connection.id, {
          lastUsedAt: new Date().toISOString(),
          consecutiveUseCount: 1
        });
      }
    } else {
      // Default: fill-first (already sorted by priority in getProviderConnections).
      // Prompt caches belong to one account, so a running conversation stays on the
      // account that served it last. Never across auth types: a conversation must not
      // stay on a prepaid key once the subscription account is free again. The same
      // goes for a plan key with agent slots in front of a pay-as-you-go key.
      const [first] = availableConnections;
      const warm = availableConnections.find((c) => c.id === options?.warmConnectionId);
      const sameBilling = warm && warm.authType === first.authType && (hasSlotLimit(warm) || !hasSlotLimit(first));
      connection = sameBilling ? warm : first;
    }

    const resolvedProxy = await resolveConnectionProxyConfig(connection.providerSpecificData || {});

    return {
      authType: connection.authType,
      apiKey: connection.apiKey,
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      idToken: connection.idToken,
      expiresAt: connection.expiresAt,
      expiresIn: connection.expiresIn,
      lastRefreshAt: connection.lastRefreshAt,
      projectId: connection.projectId,
      connectionName: connection.displayName || connection.name || connection.email || connection.id,
      copilotToken: connection.providerSpecificData?.copilotToken,
      providerSpecificData: {
        ...(connection.providerSpecificData || {}),
        connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
        connectionProxyUrl: resolvedProxy.connectionProxyUrl,
        connectionNoProxy: resolvedProxy.connectionNoProxy,
        connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
        vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
        strictProxy: resolvedProxy.strictProxy === true,
      },
      connectionId: connection.id,
      // Another account can serve this request right now: a full plan has to
      // refuse at once instead of queueing the request upstream.
      noSlotWait: canOverflow && hasSlotLimit(connection),
      // Include current status for optimization check
      testStatus: connection.testStatus,
      lastError: connection.lastError,
      // Pass full connection for clearAccountError to read modelLock_* keys
      _connection: connection
    };
  } finally {
    if (resolveMutex) resolveMutex();
  }
}

/**
 * Mark account+model as unavailable — locks modelLock_${model} in DB.
 * All errors (429, 401, 5xx, etc.) lock per model, not per account.
 * @param {string} connectionId
 * @param {number} status - HTTP status code from upstream
 * @param {string} errorText
 * @param {string|null} provider
 * @param {string|null} model - The specific model that triggered the error
 * @returns {{ shouldFallback: boolean, cooldownMs: number }}
 */
export async function markAccountUnavailable(connectionId, status, errorText, provider = null, model = null, resetsAtMs = null, lockScope = null) {
  if (!connectionId || connectionId === "noauth") return { shouldFallback: false, cooldownMs: 0 };
  if (isNonAccountError(status, errorText)) {
    log.warn("AUTH", `non-account error; no fallback [${status}] ${typeof errorText === "string" ? errorText.slice(0, 100) : "Provider error"}`);
    return { shouldFallback: false, cooldownMs: 0 };
  }
  if (isSlotsBusy(status, errorText)) {
    log.info("AUTH", `${connectionId.slice(0, 8)} | all agent slots busy, account stays available`);
    return { shouldFallback: true, cooldownMs: 0 };
  }
  const connections = await getProviderConnections({ provider });
  const conn = connections.find(c => c.id === connectionId);
  const backoffLevel = conn?.backoffLevel || 0;

  // GitHub premium-request exhaustion is account-wide until the next UTC month.
  // An Anthropic Console spend limit blocks the whole key until the date it
  // names; both lock every model on the connection.
  const githubResetAtMs = githubMonthlyResetMs(status, errorText, provider) || spendLimitResetMs(status, errorText);

  // Provider-specific precise cooldown (e.g. codex usage_limit_reached resets_at) overrides backoff
  let shouldFallback, cooldownMs, newBackoffLevel;
  // Set when the lock ends before the quota does, so clients are told the real time.
  let quotaResetMs = null;
  if (githubResetAtMs) {
    shouldFallback = true;
    cooldownMs = githubResetAtMs - Date.now();
    newBackoffLevel = 0;
  } else if (resetsAtMs && resetsAtMs > Date.now()) {
    shouldFallback = true;
    // Antigravity quota API provides exact per-model resetAt. Do not truncate it.
    // Claude's limiter headers are exact too: a five_hour/seven_day rejection
    // lasts until its reset, and a per-minute key limit frees in seconds.
    const providerId = resolveProviderId(provider);
    const remainingMs = resetsAtMs - Date.now();
    // Codex only supplies a reset for usage_limit_reached. Keep the periodic
    // recheck for longer windows that could reset early.
    const exact = providerId === "antigravity" || providerId === "claude" ||
      (providerId === "codex" && Number(status) === HTTP_STATUS.RATE_LIMITED && remainingMs <= CODEX_SESSION_WINDOW_MS);
    cooldownMs = exact ? remainingMs : Math.min(remainingMs, MAX_RATE_LIMIT_COOLDOWN_MS);
    if (cooldownMs < remainingMs) quotaResetMs = resetsAtMs;
    newBackoffLevel = 0;
  } else {
    ({ shouldFallback, cooldownMs, newBackoffLevel } = checkFallbackError(status, errorText, backoffLevel, resolveProviderId(provider)));
  }
  if (!shouldFallback) return { shouldFallback: false, cooldownMs: 0 };

  const reason = typeof errorText === "string" ? errorText.slice(0, 800) : "Provider error";
  // Account-wide limits (Claude five_hour/seven_day) block every model on the
  // account, so lock all of them at once instead of discovering it per model.
  const lockUpdate = buildModelLockUpdate(githubResetAtMs || lockScope === "account" ? null : model, cooldownMs);

  await updateProviderConnection(connectionId, {
    ...lockUpdate,
    ...buildQuotaResetUpdate(conn, Object.keys(lockUpdate)[0], quotaResetMs),
    // A missing model says nothing about the account.
    ...(Number(status) === HTTP_STATUS.NOT_FOUND ? {} : { testStatus: "unavailable" }),
    lastError: reason,
    errorCode: status,
    lastErrorAt: new Date().toISOString(),
    backoffLevel: newBackoffLevel ?? backoffLevel
  });

  const lockKey = Object.keys(lockUpdate)[0];
  const connName = conn?.displayName || conn?.name || conn?.email || connectionId.slice(0, 8);
  log.warn("AUTH", `${connName} locked ${lockKey} for ${Math.round(cooldownMs / 1000)}s [${status}]`);

  if (provider && status && reason) {
    console.error(`❌ ${provider} [${status}]: ${reason}`);
  }

  // --- Auto-disable prepaid API keys whose credit balance is used up ---
  // Anthropic answers 400/402 "Your credit balance is too low" until someone
  // tops up. Retrying every few seconds only adds latency to every request, so
  // the key leaves rotation at once; the next account serves. Re-enable it in
  // the dashboard after topping up. OAuth accounts are never affected here.
  if (conn?.authType === "apikey" && isCreditExhausted(status, errorText)) {
    await updateProviderConnection(connectionId, {
      isActive: false,
      autoDisabledAt: new Date().toISOString(),
      autoDisabledReason: "credit_exhausted",
    });
    log.warn("AUTH", `⛔ Auto-disabled ${connName}: credit balance used up [${status}]`);
    return { shouldFallback: true, cooldownMs };
  }

  // --- Auto-disable on terminal auth errors ---
  // Terminal errors: token expired/invalid/revoked (401), banned/suspended (403)
  // Only disable after consecutive failures to avoid false positives from transient issues
  const TERMINAL_AUTH_STATUSES = new Set([401, 403]);
  const TERMINAL_ERROR_MARKERS = [
    "token expired", "token invalid", "invalid token", "revoked",
    "unauthorized", "invalid api key", "invalid_api_key",
    "banned", "suspended", "restricted", "account disabled",
    "insufficient_quota", "quota exceeded", "payment required",
  ];

  if (TERMINAL_AUTH_STATUSES.has(status)) {
    const lowerError = (typeof errorText === "string" ? errorText : "").toLowerCase();
    const isTerminalError = TERMINAL_ERROR_MARKERS.some(marker => lowerError.includes(marker));

    if (isTerminalError) {
      const prevFailures = conn?.consecutiveAuthFailures || 0;
      const newFailures = prevFailures + 1;

      if (newFailures >= 3) {
        // Auto-disable after 3 consecutive terminal auth errors
        await updateProviderConnection(connectionId, {
          isActive: false,
          autoDisabledAt: new Date().toISOString(),
          autoDisabledReason: lowerError.includes("banned") || lowerError.includes("suspended") || lowerError.includes("restricted")
            ? "banned"
            : lowerError.includes("quota") || lowerError.includes("payment")
              ? "quota_exhausted"
              : "token_expired",
          consecutiveAuthFailures: newFailures,
        });
        log.warn("AUTH", `⛔ Auto-disabled ${connName} after ${newFailures} consecutive auth failures [${status}]: ${reason}`);
      } else {
        // Increment failure counter
        await updateProviderConnection(connectionId, {
          consecutiveAuthFailures: newFailures,
        });
        log.warn("AUTH", `${connName} auth failure ${newFailures}/3 [${status}]: ${reason}`);
      }
    }
  }

  return { shouldFallback: true, cooldownMs };
}

/**
 * Clear account error status on successful request.
 * - Clears modelLock_${model} (the model that just succeeded)
 * - Lazy-cleans any other expired modelLock_* keys
 * - Resets error state only if no active locks remain
 * @param {string} connectionId
 * @param {object} currentConnection - credentials object (has _connection) or raw connection
 * @param {string|null} model - model that succeeded
 */
export async function clearAccountError(connectionId, currentConnection, model = null) {
  if (!connectionId || connectionId === "noauth") return;
  const conn = currentConnection._connection || currentConnection;
  const now = Date.now();
  // Cleared locks remain in JSON as null. Rewriting them on every success can
  // also erase a newer lock set by a concurrent request.
  const allLockKeys = Object.keys(conn).filter(k => k.startsWith("modelLock_") && conn[k]);

  if (!conn.testStatus && !conn.lastError && allLockKeys.length === 0) return;

  // Keys to clear: current model's lock + all expired locks
  const keysToClear = allLockKeys.filter(k => {
    if (model && k === `modelLock_${model}`) return true; // succeeded model
    if (model && k === "modelLock___all") return true;    // account-level lock
    const expiry = conn[k];
    return expiry && new Date(expiry).getTime() <= now;   // expired
  });

  if (keysToClear.length === 0 && conn.testStatus !== "unavailable" && !conn.lastError) return;

  // Check if any active locks remain after clearing
  const remainingActiveLocks = allLockKeys.filter(k => {
    if (keysToClear.includes(k)) return false;
    const expiry = conn[k];
    return expiry && new Date(expiry).getTime() > now;
  });

  if (!keysToClear.length && remainingActiveLocks.length) return;
  const clearObj = Object.fromEntries(keysToClear.map(k => [k, null]));

  // Only reset error state if no active locks remain
  if (remainingActiveLocks.length === 0) {
    Object.assign(clearObj, {
      testStatus: "active",
      lastError: null,
      errorCode: null,
      lastErrorAt: null,
      backoffLevel: 0,
      consecutiveAuthFailures: 0
    });
  }

  await updateProviderConnection(connectionId, clearObj);
}

/**
 * Extract API key from request headers
 */
export function extractApiKey(request) {
  // Check Authorization header first
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }

  // Check Anthropic x-api-key header
  const xApiKey = request.headers.get("x-api-key");
  if (xApiKey) {
    return xApiKey;
  }

  // Same sources as the middleware (dashboardGuard.js), otherwise a key sent as
  // x-goog-api-key / ?key= passes the gate but reads as "no key" here.
  const googKey = request.headers.get("x-goog-api-key");
  if (googKey) return googKey;
  try {
    return new URL(request.url).searchParams.get("key") || null;
  } catch {
    return null;
  }
}

/**
 * Validate API key (optional - for local use can skip)
 */
export async function isValidApiKey(apiKey) {
  if (!apiKey) return false;
  return await validateApiKey(apiKey);
}

export async function accessLimitResponse(request, options = {}) {
  const apiKey = extractApiKey(request);
  if (!apiKey) return null;
  const { accessDenialForSecret } = await import("@/lib/access/enforce.js");
  const denial = await accessDenialForSecret(apiKey, options);
  if (!denial) return null;
  const status = denial.status === 403 ? HTTP_STATUS.FORBIDDEN : HTTP_STATUS.RATE_LIMITED;
  return errorResponse(status, denial.message);
}
