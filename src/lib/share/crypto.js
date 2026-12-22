import crypto from "node:crypto";

const SHARE_ID_BYTES = 16;
const SHARE_SECRET_BYTES = 32;

export function generateShareId() {
  return crypto.randomBytes(SHARE_ID_BYTES).toString("base64url");
}

export function generateShareSecret() {
  return crypto.randomBytes(SHARE_SECRET_BYTES).toString("base64url");
}

export function hashShareSecret(secret) {
  return crypto.createHash("sha256").update(String(secret ?? ""), "utf8").digest("hex");
}

// Both sides are sha256 hex (64 ASCII chars), so the buffers always have the
// same length. The length guard stays as a defensive check before timingSafeEqual.
export function shareSecretMatches(secret, storedHash) {
  if (typeof secret !== "string" || !secret || typeof storedHash !== "string" || !storedHash) return false;
  const presented = Buffer.from(hashShareSecret(secret), "utf8");
  const stored = Buffer.from(storedHash, "utf8");
  if (presented.length !== stored.length) return false;
  return crypto.timingSafeEqual(presented, stored);
}

export function maskApiKey(key) {
  if (!key || typeof key !== "string") return "";
  const trimmed = key.trim();
  if (trimmed.length <= 12) return `${trimmed.slice(0, 3)}...`;
  return `${trimmed.slice(0, 7)}...${trimmed.slice(-4)}`;
}
