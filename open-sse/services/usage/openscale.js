// Pay-as-you-go balance of an OpenScale account. Not part of their public API
// reference, but the official CLI reads it with a plain API key
// (`openscale balance`, checked against version 0.1.10).
import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { toFiniteNumber } from "./shared.js";

const BALANCE_URL = "https://app.openscale.so/api/cli/balance";
const MICRO = 1e6;

export async function getOpenScaleBalance(apiKey, proxyOptions = null) {
  const response = await proxyAwareFetch(BALANCE_URL, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  }, proxyOptions);
  if (response.status === 401 || response.status === 403) return { message: "OpenScale did not accept this API key." };
  if (!response.ok) return { message: `OpenScale balance API error (${response.status}).` };
  const data = await response.json().catch(() => null);
  const balance = toFiniteNumber(data?.balanceUusd, null);
  if (balance === null) return { message: "OpenScale returned no balance." };
  const spent = toFiniteNumber(data.spent24hUusd, null);
  return {
    quotas: {
      balance: {
        name: "Balance",
        used: 0,
        total: Math.max(0, balance) / MICRO,
        remainingPercentage: balance > 0 ? 100 : 0,
        resetAt: null,
        isCreditBalance: true,
        currency: "USD",
        ...(spent === null ? {} : { spent24h: Math.max(0, spent) / MICRO }),
      },
    },
  };
}
