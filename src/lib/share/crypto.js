import crypto from "node:crypto";
import { loadJwtSecret } from "@/lib/auth/jwtSecret.js";

const SHARE_ID_BYTES = 16;
const SHARE_SECRET_BYTES = 32;
const ENC_VERSION = "v1";
const ENC_KEY_INFO = "420router/share-link-secret";
const ENC_IV_BYTES = 12;
const ENC_TAG_BYTES = 16;

export function generateShareId() {
  return crypto.randomBytes(SHARE_ID_BYTES).toString("base64url");
}

export function generateShareSecret() {
  return crypto.randomBytes(SHARE_SECRET_BYTES).toString("base64url");
}

export function hashShareSecret(secret) {
  return crypto.createHash("sha256").update(String(secret ?? ""), "utf8").digest("hex");
}

function encryptionKey() {
  return Buffer.from(crypto.hkdfSync("sha256", loadJwtSecret(), "", ENC_KEY_INFO, 32));
}

// The link id is bound as additional data, so a stored value cannot be moved to
// another link.
export function encryptShareSecret(secret, linkId) {
  const iv = crypto.randomBytes(ENC_IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv, { authTagLength: ENC_TAG_BYTES });
  cipher.setAAD(Buffer.from(String(linkId), "utf8"));
  const data = Buffer.concat([cipher.update(String(secret), "utf8"), cipher.final()]);
  return [ENC_VERSION, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url"))].join(".");
}

/** @returns {string|null} null when the value is missing, damaged or was written with another server secret */
export function decryptShareSecret(value, linkId) {
  try {
    const [version, iv, tag, data] = String(value || "").split(".");
    if (version !== ENC_VERSION || !iv || !tag || !data) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"), { authTagLength: ENC_TAG_BYTES });
    decipher.setAAD(Buffer.from(String(linkId), "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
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
