/**
 * Kilocode usage handler
 *
 * Official kilo-gateway surface: GET /api/profile + GET /api/profile/balance
 * on https://api.kilo.ai. Optional X-Kilocode-OrganizationID for org balances.
 */

import { U, fetchWithTimeout, toFiniteNumber } from "./shared.js";

function usageUrls() {
  return U("kilocode");
}

function kiloHeaders(token, orgId) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (orgId) headers["X-Kilocode-OrganizationID"] = orgId;
  return headers;
}

async function fetchJson(url, headers, proxyOptions) {
  if (!url) return { ok: false, status: 0, data: null };
  const response = await fetchWithTimeout(url, { method: "GET", headers }, 15000, proxyOptions);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

function creditBalance(value) {
  const n = toFiniteNumber(value, Number.NaN);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.round(n * 1e6) / 1e6);
}

function resolvePlan(profile, orgId) {
  const orgs = Array.isArray(profile?.organizations) ? profile.organizations : [];
  if (orgId) {
    const org = orgs.find((item) => item && item.id === orgId);
    if (org?.name) return String(org.name).trim();
    return "Kilo Organization";
  }
  if (profile?.hasPersonalAccount === true) return "Personal";
  if (orgs[0]?.name) return String(orgs[0].name).trim();
  return "Kilo Code";
}

function remainingCreditsQuota(balanceUsd, depleted) {
  const remaining = creditBalance(balanceUsd);
  const empty = depleted === true || remaining <= 0;
  return {
    used: empty ? 0 : remaining,
    total: empty ? 1 : remaining,
    remaining: empty ? 0 : 100,
    remainingPercentage: empty ? 0 : 100,
    resetAt: null,
    unlimited: false,
  };
}

export function parseKilocodeUsage(profile, balance, orgId) {
  const plan = resolvePlan(profile, orgId);
  const depleted = balance?.isDepleted === true;
  const remainingUsd = creditBalance(balance?.balance);
  return {
    plan,
    quotas: {
      "Remaining (USD)": remainingCreditsQuota(remainingUsd, depleted),
    },
  };
}

export async function getKilocodeUsage(accessToken, apiKey, providerSpecificData = {}, proxyOptions = null) {
  const token = (typeof accessToken === "string" && accessToken.trim())
    || (typeof apiKey === "string" && apiKey.trim())
    || "";
  if (!token) {
    return { message: "No Kilocode credentials available. Re-authorize the connection." };
  }

  const urls = usageUrls();
  const profileUrl = urls.profileUrl || "https://api.kilo.ai/api/profile";
  const balanceUrl = urls.balanceUrl || "https://api.kilo.ai/api/profile/balance";
  const orgId = providerSpecificData?.orgId || providerSpecificData?.organizationId || null;
  const headers = kiloHeaders(token, orgId);

  let profileRes;
  let balanceRes;
  try {
    [profileRes, balanceRes] = await Promise.all([
      fetchJson(profileUrl, headers, proxyOptions),
      fetchJson(balanceUrl, headers, proxyOptions),
    ]);
  } catch (error) {
    return { message: `Kilocode connected. Unable to fetch usage: ${error.message}` };
  }

  if (profileRes.status === 401 || profileRes.status === 403
      || balanceRes.status === 401 || balanceRes.status === 403) {
    const status = profileRes.status === 401 || profileRes.status === 403 ? profileRes.status : balanceRes.status;
    return { message: `Kilocode token expired or unauthorized (${status}). Re-authorize the connection.` };
  }

  if (!profileRes.ok && !balanceRes.ok) {
    return { message: `Kilocode connected. Usage API temporarily unavailable (${profileRes.status || balanceRes.status}).` };
  }

  if (!balanceRes.ok) {
    const plan = profileRes.ok ? resolvePlan(profileRes.data, orgId) : "Kilo Code";
    return {
      plan,
      message: `Kilocode connected. Credit balance unavailable (${balanceRes.status}).`,
      quotas: {},
    };
  }

  return parseKilocodeUsage(profileRes.ok ? profileRes.data : null, balanceRes.data || {}, orgId);
}
