// Per-API-key request rate limit. Empty means no limit. A set limit is a
// fixed one-minute window counted in this process: one API call is one
// request, retries after a 429 are new requests, and a restart clears the
// window. The check runs once, in the dashboard proxy, after the account
// cap, so a request already rejected for the monthly cap does not consume
// a slot and handlers cannot count it a second time.

import { getApiKeyBySecret } from "@/lib/db/repos/apiKeysRepo.js";

export const REQUEST_LIMIT_WINDOW_MS = 60 * 1000;
export const REQUEST_LIMIT_MAX = 1_000_000;

const buckets = new Map();

export function parseRequestLimit(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean" || typeof value === "object") {
    throw new Error("Request limit must be a whole number");
  }
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 1 || n > REQUEST_LIMIT_MAX) {
    throw new Error(`Request limit must be a whole number from 1 to ${REQUEST_LIMIT_MAX}, or empty`);
  }
  return n;
}

export function takeRequestSlot(keyId, limit, now = Date.now()) {
  if (!keyId || !Number.isInteger(limit) || limit < 1) return { ok: true };
  let bucket = buckets.get(keyId);
  if (!bucket || now - bucket.start >= REQUEST_LIMIT_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    buckets.set(keyId, bucket);
  }
  if (bucket.count >= limit) {
    const retryAfter = Math.max(1, Math.ceil((bucket.start + REQUEST_LIMIT_WINDOW_MS - now) / 1000));
    return { ok: false, retryAfter };
  }
  bucket.count += 1;
  return { ok: true, remaining: limit - bucket.count };
}

export function resetRequestSlots() {
  buckets.clear();
}

export async function requestLimitDenial(secret, now = Date.now()) {
  if (!secret) return null;
  const record = await getApiKeyBySecret(secret);
  if (!record?.isActive || !Number.isInteger(record.requestLimit)) return null;
  const slot = takeRequestSlot(record.id, record.requestLimit, now);
  if (slot.ok) return null;
  return {
    status: 429,
    retryAfter: slot.retryAfter,
    message: `Request limit reached (${record.requestLimit} per minute). Retry after ${slot.retryAfter}s.`,
  };
}
