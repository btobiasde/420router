import { NextResponse } from "next/server";
import { getClientIp } from "@/lib/auth/loginLimiter";
import { getApiKeyById } from "@/lib/db/repos/apiKeysRepo.js";
import { getShareLinkById, storeShareLinkSecret, touchShareLinkLastUsed } from "./repo.js";
import { encryptShareSecret, shareSecretMatches } from "./crypto.js";
import { SHARE_READ_RATE, SHARE_REGENERATE_RATE, takeShareRateSlot } from "./rateLimit.js";

export const INVALID_LINK_MESSAGE = "Invalid or revoked link";

export function shareOk(data, message = "OK", status = 200) {
  return NextResponse.json({ success: true, data, message }, { status });
}

export function shareFail(message = INVALID_LINK_MESSAGE, status = 404) {
  return NextResponse.json({ success: false, data: null, message }, { status });
}

export function shareRateLimited(retryAfter) {
  return NextResponse.json(
    { success: false, data: null, message: "Too many requests" },
    { status: 429, headers: { "Retry-After": String(retryAfter) } }
  );
}

// Missing link, revoked link, expired link, deleted key and wrong secret all
// produce the same 404 so an id alone cannot be probed for existence.
export async function resolveActiveShare(id, request, { regenerate = false } = {}) {
  const ip = getClientIp(request);
  const rate = regenerate ? SHARE_REGENERATE_RATE : SHARE_READ_RATE;
  const slot = takeShareRateSlot(regenerate ? "regenerate" : "read", ip, id, rate);
  if (!slot.ok) return { response: shareRateLimited(slot.retryAfter) };

  const link = await getShareLinkById(id);
  if (!link || link.revokedAt) return { response: shareFail() };

  const nowMs = Date.now();
  if (link.expiresAt && Date.parse(link.expiresAt) <= nowMs) return { response: shareFail() };

  // A deactivated key (account deleted or key switched off by an admin) must
  // not stay reachable, and must not be re-activated through regenerate.
  const apiKey = await getApiKeyById(link.apiKeyId);
  if (!apiKey || !apiKey.isActive) return { response: shareFail() };

  const presented = request.headers.get("x-share-secret") || "";
  if (!shareSecretMatches(presented, link.secretHash)) return { response: shareFail() };

  // Links from before secretEnc existed become visible to admins once opened.
  if (!link.secretEnc) {
    try {
      await storeShareLinkSecret(link.id, encryptShareSecret(presented, link.id));
    } catch (error) {
      console.log(`[share] could not store link for display: ${error?.message || error}`);
    }
  }

  await touchShareLinkLastUsed(link.id, nowMs);
  return { link, apiKey };
}
