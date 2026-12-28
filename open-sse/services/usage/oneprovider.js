/**
 * OneProvider usage - GET https://api.oneprovider.dev/v1/dashboard/balance
 * Auth: Bearer <apiKey>. Prepaid USD balance, no quota windows.
 */

import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { U } from "./shared.js";

const BALANCE_URL = U("oneprovider").url;
const PLAN = "OneProvider";

export async function getOneProviderUsage(apiKey = null, proxyOptions = null) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return { message: "OneProvider API key not available. Add a key to view the balance." };

  try {
    const response = await proxyAwareFetch(
      BALANCE_URL,
      { method: "GET", headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } },
      proxyOptions,
    );

    if (response.status === 401 || response.status === 403) {
      return { plan: PLAN, message: "OneProvider rejected the API key. Check whether it is disabled or expired." };
    }
    if (!response.ok) return { plan: PLAN, message: `OneProvider balance API error (${response.status}).` };

    const data = await response.json().catch(() => null);
    const balance = data?.balance_usd == null ? NaN : Number(data.balance_usd);
    if (!Number.isFinite(balance)) return { plan: PLAN, message: "OneProvider returned no balance." };

    const total = Math.max(0, balance);
    return {
      plan: data.is_active === false ? `${PLAN} (Key paused)` : PLAN,
      quotas: {
        "Balance (USD)": {
          used: 0,
          total,
          remainingPercentage: total > 0 ? 100 : 0,
          resetAt: null,
          unlimited: false,
          isCreditBalance: true,
          currency: "USD",
        },
      },
    };
  } catch (error) {
    return { message: `OneProvider error: ${error.message}` };
  }
}
