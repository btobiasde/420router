import { AI_PROVIDERS } from "@/shared/constants/providers";

export function usesAwsCredentialForm(provider) {
  return AI_PROVIDERS[provider]?.credentialForm === "aws";
}

// Credential-bearing keys inside providerSpecificData. Cookie jars, session
// tokens and storage states are as sensitive as the apiKey itself, so they
// never leave the server - the dashboard only needs to know they exist.
const SENSITIVE_KEY_PATTERN = /(cookie|token|secret|password|storageState|session)/i;

export function isSensitiveProviderDataKey(key) {
  return SENSITIVE_KEY_PATTERN.test(String(key));
}

function hasValue(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

function sanitize(value, found) {
  if (Array.isArray(value)) {
    return value.map((entry) => sanitize(entry, found));
  }
  if (!value || typeof value !== "object") return value;

  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isSensitiveProviderDataKey(key)) {
      if (hasValue(entry)) found.add(key);
      continue;
    }
    out[key] = sanitize(entry, found);
  }
  return out;
}

export function toProviderConnectionResponse(connection) {
  const { apiKey, accessToken, refreshToken, idToken, ...safe } = connection;

  if (!connection.providerSpecificData) return safe;

  const found = new Set();
  const providerSpecificData = sanitize(connection.providerSpecificData, found);
  for (const key of found) providerSpecificData[`has${key[0].toUpperCase()}${key.slice(1)}`] = true;

  return { ...safe, providerSpecificData };
}
