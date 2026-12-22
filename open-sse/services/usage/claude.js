/**
 * Claude usage handler
 */

import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { ANTHROPIC_API_VERSION, CLAUDE_CLI_VERSION } from "../../providers/shared.js";
import { U, parseResetTime } from "./shared.js";
import { parseClaudeResetGrants, parseClaudeLimits, parseWeeklyBreakdown } from "./claudeLimitsParse.js";

export { parseClaudeResetGrants, parseClaudeLimits, parseWeeklyBreakdown };

const CLAUDE_CONFIG = {
  oauthUsageUrl: U("claude").oauthUrl,
  usageUrl: U("claude").orgUrl,
  settingsUrl: U("claude").settingsUrl,
  profileUrl: U("claude").profileUrl,
  resetUrl: U("claude").resetUrl,
  apiVersion: ANTHROPIC_API_VERSION,
  // Reset grants are gated by surface: only "(external, cli)" UA is eligible
  userAgent: `claude-cli/${CLAUDE_CLI_VERSION} (external, cli)`,
};

const OAUTH_429_COOLDOWN_MS = 300000;
const USAGE_CACHE_TTL_MS = 300000;
const oauthCooldown = new Map();
const usageCache = new Map();

function isConsumerOAuthToken(accessToken) {
  return typeof accessToken === "string" && accessToken.startsWith("sk-ant-oat");
}

function parseOAuthUsage(data) {
  const quotas = {};
  const hasUtilization = (window) =>
    window && typeof window === "object" && typeof window.utilization === "number";

  const createQuotaObject = (window) => {
    const used = window.utilization;
    const remaining = Math.max(0, 100 - used);
    return {
      used,
      total: 100,
      remaining,
      remainingPercentage: remaining,
      resetAt: parseResetTime(window.resets_at),
      unlimited: false,
    };
  };

  if (hasUtilization(data.five_hour)) {
    quotas["session (5h)"] = createQuotaObject(data.five_hour);
  }
  if (hasUtilization(data.seven_day)) {
    quotas["weekly (7d)"] = createQuotaObject(data.seven_day);
  }
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("seven_day_") && key !== "seven_day" && hasUtilization(value)) {
      const modelName = key.replace("seven_day_", "");
      quotas[`weekly ${modelName} (7d)`] = createQuotaObject(value);
    }
  }
  if (Array.isArray(data.limits)) {
    for (const limit of data.limits) {
      if (limit?.kind !== "weekly_scoped") continue;
      const modelName = String(limit?.scope?.model?.display_name || "").trim().toLowerCase();
      if (!modelName || typeof limit.percent !== "number") continue;
      quotas[`weekly ${modelName} (7d)`] = createQuotaObject({
        utilization: Math.max(0, Math.min(100, limit.percent)),
        resets_at: limit.resets_at,
      });
    }
  }
  return {
    plan: "Claude Code",
    extraUsage: data.extra_usage ?? null,
    resetCredits: parseClaudeResetGrants(data.cedar_ember),
    limits: parseClaudeLimits(data.limits, data.weekly_scoped_shares),
    weeklyBreakdown: parseWeeklyBreakdown(data.seven_day_breakdown),
    quotas,
  };
}

// Dedup + short TTL cache per access token. Many tabs / many accounts / auto-refresh
// all funnel through here; without this each call hits Anthropic and triggers 429.
export async function getClaudeUsage(accessToken, proxyOptions = null, options = {}) {
  const force = options?.force === true;

  if (!force && accessToken) {
    const hit = usageCache.get(accessToken);
    if (hit?.promise) return hit.promise;
    if (hit && hit.expiresAt > Date.now()) return hit.result;
  }

  const stale = (!force && accessToken && usageCache.get(accessToken)?.result) || null;

  const promise = (async () => {
    const result = await fetchClaudeUsageRaw(accessToken, proxyOptions);
    if (accessToken && result?.quotas && Object.keys(result.quotas).length) {
      usageCache.set(accessToken, {
        result,
        expiresAt: Date.now() + USAGE_CACHE_TTL_MS,
      });
      notifyFreshClaudeUsage(options?.observe, result);
      return result;
    }
    // Soft failure (429/error): prefer the last good read over a transient error
    if (stale) return stale;
    return result;
  })();

  if (accessToken) usageCache.set(accessToken, { promise });
  return promise;
}

// Last completed usage read for this token, if any. Never triggers a fetch.
export function getCachedClaudeUsage(accessToken) {
  if (!accessToken) return null;
  const hit = usageCache.get(accessToken);
  return hit?.result || null;
}

// Fresh network reads only. Cache hits return above and do not call this.
function notifyFreshClaudeUsage(observe, usage) {
  const fn = globalThis.__claudeUsageObserver;
  if (!observe?.id || typeof fn !== "function") return;
  try {
    fn({ id: observe.id, name: observe.name || observe.id, usage });
  } catch (error) {
    console.warn(`[ClaudeDiscord] observe failed: ${error.message}`);
  }
}

async function fetchClaudeUsageRaw(accessToken, proxyOptions = null) {
  try {
    const cooldownUntil = oauthCooldown.get(accessToken);
    if (cooldownUntil && Date.now() < cooldownUntil) {
      if (isConsumerOAuthToken(accessToken)) {
        return { message: "Claude usage endpoint is cooling down after rate-limit. Last values stay until the next refresh." };
      }
      return await getClaudeUsageLegacy(accessToken, proxyOptions);
    }

    // Primary: OAuth usage endpoint (Claude Code consumer OAuth tokens)
    // cedar_ember=1 adds the "limit reset" grant block (same flag Claude Code sends)
    const oauthResponse = await proxyAwareFetch(`${CLAUDE_CONFIG.oauthUsageUrl}?cedar_ember=1`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "anthropic-beta": "oauth-2025-04-20",
        "anthropic-version": CLAUDE_CONFIG.apiVersion,
        "User-Agent": CLAUDE_CONFIG.userAgent,
      },
    }, proxyOptions);

    if (oauthResponse.ok) {
      const data = await oauthResponse.json();
      return parseOAuthUsage(data);
    }

    if (oauthResponse.status === 429) {
      oauthCooldown.set(accessToken, Date.now() + OAUTH_429_COOLDOWN_MS);
      return { message: "Claude usage is rate-limited. Quota bars return on the next successful refresh." };
    }

    // Consumer Claude Code tokens cannot use the org admin API.
    if (isConsumerOAuthToken(accessToken)) {
      return {
        message: `Claude OAuth usage returned ${oauthResponse.status}. Chat still works; quota will retry shortly.`,
      };
    }

    console.warn(`[Claude Usage] OAuth endpoint returned ${oauthResponse.status}, falling back to legacy`);
    return await getClaudeUsageLegacy(accessToken, proxyOptions);
  } catch (error) {
    return { message: `Claude connected. Unable to fetch usage: ${error.message}` };
  }
}

// Spend one reset grant: refills the limits listed in grant.clears. Irreversible.
export async function consumeClaudeResetGrant(accessToken, grantId, proxyOptions = null) {
  if (!accessToken) throw new Error("No Claude access token available. Please re-authorize the connection.");
  if (!/^[a-z0-9_-]{1,40}$/.test(grantId || "")) throw new Error("Invalid reset grant id.");

  const headers = {
    "Authorization": `Bearer ${accessToken}`,
    "anthropic-beta": "oauth-2025-04-20",
    "anthropic-version": CLAUDE_CONFIG.apiVersion,
    "User-Agent": CLAUDE_CONFIG.userAgent,
    "Content-Type": "application/json",
  };

  const profileRes = await proxyAwareFetch(CLAUDE_CONFIG.profileUrl, { method: "GET", headers }, proxyOptions);
  const profile = await profileRes.json().catch(() => null);
  const orgId = profile?.organization?.uuid;
  if (!profileRes.ok || !orgId) throw new Error(`Cannot resolve Claude organization (${profileRes.status}).`);

  const res = await proxyAwareFetch(CLAUDE_CONFIG.resetUrl.replace("{org_id}", orgId), {
    method: "POST",
    headers,
    body: JSON.stringify({ program: "cedar_ember", grant_id: grantId, request_id: crypto.randomUUID() }),
  }, proxyOptions);
  const data = await res.json().catch(() => null);

  usageCache.delete(accessToken); // next read must show refilled limits
  return {
    ok: res.ok && data?.result === "reset",
    status: res.status,
    result: data?.result || null,
    reason: data?.reason || null,
    resetsLeft: data?.resets_left ?? null,
    message: data?.error?.message || null,
  };
}

/**
 * Legacy Claude usage for API key / org admin users
 */
async function getClaudeUsageLegacy(accessToken, proxyOptions = null) {
  try {
    const settingsResponse = await proxyAwareFetch(CLAUDE_CONFIG.settingsUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "anthropic-version": CLAUDE_CONFIG.apiVersion,
      },
    }, proxyOptions);

    if (settingsResponse.ok) {
      const settings = await settingsResponse.json();

      if (settings.organization_id) {
        const usageResponse = await proxyAwareFetch(
          CLAUDE_CONFIG.usageUrl.replace("{org_id}", settings.organization_id),
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "anthropic-version": CLAUDE_CONFIG.apiVersion,
            },
          },
          proxyOptions,
        );

        if (usageResponse.ok) {
          const usage = await usageResponse.json();
          return {
            plan: settings.plan || "Unknown",
            organization: settings.organization_name,
            quotas: usage,
          };
        }
      }

      return {
        plan: settings.plan || "Unknown",
        organization: settings.organization_name,
        message: "Claude connected. Org usage needs an admin API key; OAuth quota is used for Claude Code tokens.",
      };
    }

    return { message: "Claude connected. Could not load usage from Anthropic." };
  } catch (error) {
    return { message: `Claude connected. Unable to fetch usage: ${error.message}` };
  }
}
