import { assertPublicUrlResolved } from "@/shared/utils/ssrfGuard.js";

const URL_LIKE = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const URL_KEY = /(url|uri|host|domain|endpoint|proxy|datadir|profile)/i;
// These values become part of a hostname or path (https://x.${region}.example.com).
const PLAIN_KEY = /(region|location|account|project|deployment)/i;
const PLAIN_VALUE = /^[a-z0-9._-]+$/i;

function hasServerTarget(value, key = "") {
  if (value === null || value === undefined || value === "" || value === false) return false;
  if (Array.isArray(value)) return value.some((entry) => hasServerTarget(entry, key));
  if (typeof value === "object") return Object.entries(value).some(([k, v]) => hasServerTarget(v, k));
  if (PLAIN_KEY.test(key) && !PLAIN_VALUE.test(String(value).trim())) return true;
  return URL_KEY.test(key) || (typeof value === "string" && URL_LIKE.test(value));
}

/**
 * An operator adds a new account to a known provider and nothing else: no
 * overwrite, no place ahead of existing accounts, no proxy and no other server,
 * which could redirect live traffic or reach the internal network.
 *
 * @returns {{ body?: object, error?: string }}
 */
export function operatorConnectionInput(body = {}) {
  if (body.provider === "ollama-local" || hasServerTarget(body.providerSpecificData)
    || hasServerTarget(body.baseUrl, "url") || hasServerTarget(body.baseURL, "url") || hasServerTarget(body.ollamaHostUrl, "url")) {
    return { error: "This provider needs a custom server address. Ask an admin to add it." };
  }
  const { provider, apiKey, name, displayName, defaultModel, providerSpecificData } = body;
  return { body: { provider, apiKey, name, displayName, defaultModel, providerSpecificData, allowOverwrite: false } };
}

/** @returns {Promise<string|null>} reason why an operator may not create this node */
export async function operatorNodeError({ baseUrl, prefix }, nodes) {
  const wanted = String(prefix || "").trim().toLowerCase();
  if (nodes.some((node) => String(node.prefix || "").trim().toLowerCase() === wanted)) {
    return "This prefix is already in use";
  }
  return operatorUrlError(baseUrl);
}

export async function operatorUrlError(baseUrl) {
  if (!baseUrl) return null;
  try {
    await assertPublicUrlResolved(String(baseUrl).trim());
    return null;
  } catch {
    return "URL not allowed";
  }
}
