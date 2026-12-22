import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { setDashboardAuthCookie, verifyDashboardPassword } from "@/lib/auth/dashboardSession";
import { isOidcConfigured } from "@/lib/auth/oidc";
import { isSamlConfigured } from "@/lib/auth/saml.js";
import { checkLock, recordFail, recordSuccess, getClientIp } from "@/lib/auth/loginLimiter";
import { safeEqual } from "@/lib/auth/safeEqual.js";
import { isLocalRequest } from "@/dashboardGuard";
import { getPrimaryAdmin, getUserByUsername, verifyUserPassword, touchLastLogin } from "@/lib/db/repos/usersRepo.js";

const FAIL = { error: "Invalid credentials" };
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function fail(status = 401, extraHeaders = {}) {
  return NextResponse.json(FAIL, { status, headers: extraHeaders });
}

function isTunnelRequest(request, settings) {
  const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();
  const tunnelHost = settings.tunnelUrl ? new URL(settings.tunnelUrl).hostname.toLowerCase() : "";
  const tailscaleHost = settings.tailscaleUrl ? new URL(settings.tailscaleUrl).hostname.toLowerCase() : "";
  const netbirdHost = settings.netbirdUrl ? new URL(settings.netbirdUrl).hostname.toLowerCase() : "";
  return (tunnelHost && host === tunnelHost) || (tailscaleHost && host === tailscaleHost) || (netbirdHost && host === netbirdHost);
}

async function reject(ip) {
  recordFail(ip);
  const postLock = checkLock(ip);
  if (postLock.locked) return fail(429, { "Retry-After": String(postLock.retryAfter) });
  return fail(401);
}

export async function POST(request) {
  try {
    const ip = getClientIp(request);
    const lock = checkLock(ip);
    if (lock.locked) return fail(429, { "Retry-After": String(lock.retryAfter) });

    let password = "";
    let username = "";
    try {
      const body = await request.json();
      password = typeof body?.password === "string" ? body.password : "";
      username = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
    } catch {
      return fail(401);
    }

    const settings = await getSettings();

    if (isTunnelRequest(request, settings) && settings.tunnelDashboardAccess !== true) {
      return fail(401);
    }

    if (settings.authMode === "sso" || settings.authMode === "saml" || settings.authMode === "oidc") {
      const ssoType = settings.ssoType || (settings.authMode === "saml" ? "saml" : "oidc");
      if (ssoType === "saml" && isSamlConfigured(settings)) return fail(401);
      if (ssoType === "oidc" && isOidcConfigured(settings)) return fail(401);
    }

    if (username) {
      let user = await verifyUserPassword(username, password);
      if (!user) {
        const named = await getUserByUsername(username);
        const defaultPasswordOnly = !settings.password && !process.env.INITIAL_PASSWORD;
        if (named?.role === "admin" && named.isActive && !defaultPasswordOnly && await verifyDashboardPassword(password)) {
          user = named;
        }
      }
      if (!user) return reject(ip);
      recordSuccess(ip);
      await touchLastLogin(user.id);
      const cookieStore = await cookies();
      await setDashboardAuthCookie(cookieStore, request, {
        userId: user.id,
        role: user.role,
        username: user.username,
        sv: user.sessionVersion || 0,
      });
      return NextResponse.json({ success: true, role: user.role, mustChangePassword: false }, { headers: NO_STORE_HEADERS });
    }

    const storedHash = settings.password;
    let isValid = false;
    if (storedHash) {
      isValid = await bcrypt.compare(password, storedHash);
    } else {
      const initialPassword = process.env.INITIAL_PASSWORD || "123456";
      isValid = safeEqual(password, initialPassword);
    }

    if (!isValid) return reject(ip);

    recordSuccess(ip);
    const admin = await getPrimaryAdmin();
    if (admin?.id) await touchLastLogin(admin.id);

    // Default password still in use on a remote client: never issue a session
    // (CVE-2026-56679 class). Change it locally or set INITIAL_PASSWORD.
    const mustChangePassword =
      !storedHash && !process.env.INITIAL_PASSWORD && !isLocalRequest(request);
    if (mustChangePassword) {
      return NextResponse.json(
        { success: false, error: "Default password must be changed before remote access. Change it from the local machine (or set INITIAL_PASSWORD).", mustChangePassword },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const cookieStore = await cookies();
    await setDashboardAuthCookie(cookieStore, request, {
      role: "admin",
      username: admin?.username || "admin",
      ...(admin?.id ? { userId: admin.id, sv: admin.sessionVersion || 0 } : {}),
    });

    return NextResponse.json({ success: true, role: "admin", mustChangePassword: false }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.log(`[auth] login failed: ${error?.message || "error"}`);
    return fail(401);
  }
}
