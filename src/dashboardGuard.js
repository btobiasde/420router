import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/auth/safeEqual.js";
import { getSettings, validateApiKey } from "@/lib/localDb";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { OPERATOR_HOME, operatorApiAllowed, operatorPageAllowed } from "@/lib/auth/operatorPolicy.js";
import { verifyDashboardAuthToken, getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { hasTrustedPeerHeaders } from "@/lib/auth/trustedPeer";
import { getUserById } from "@/lib/db/repos/usersRepo.js";
import { accessDenialForSecret } from "@/lib/access/enforce.js";
import { requestLimitDenial } from "@/lib/access/requestLimit.js";
import { recordRequestError, ROUTER_LIMIT_SOURCE } from "@/lib/db/repos/requestErrorsRepo.js";

const CLI_TOKEN_HEADER = "x-9r-cli-token";
const CLI_TOKEN_SALT = "9r-cli-auth";

let cachedCliToken = null;
async function getCliToken() {
  if (!cachedCliToken) cachedCliToken = await getConsistentMachineId(CLI_TOKEN_SALT);
  return cachedCliToken;
}

async function hasValidCliToken(request) {
  const token = request.headers.get(CLI_TOKEN_HEADER);
  if (!token) return false;
  return safeEqual(token, await getCliToken());
}

// Public API paths — no auth required (LLM API has its own key auth inside handler).
const PUBLIC_API_PATHS = [
  "/api/health",
  // Own token check in the handler (DRAIN_TOKEN); nginx does not expose it.
  "/api/drain",
  "/api/init",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/status",
  "/api/auth/oidc",
  "/api/auth/saml",
  "/api/auth/discord",
  "/api/share",
];

// Public top-level prefixes (LLM API endpoints with their own API key auth).
// Keep root-level rewrites here too: middleware runs before Next.js rewrites.
// Every `source` of a rewrite in next.config.mjs that targets an LLM endpoint
// belongs here - a rewrite the middleware does not know about skips the API key,
// account-lock and request-limit checks below entirely.
const PUBLIC_PREFIXES = ["/v1", "/v1beta", "/api/v1", "/api/v1beta", "/codex", "/responses", "/systemone"];

// Always require JWT token regardless of requireLogin setting
const ALWAYS_PROTECTED = [
  "/api/shutdown",
  "/api/settings/database",
  "/api/version/shutdown",
  "/api/version/update",
  "/api/oauth/cursor/auto-import",
  "/api/oauth/kiro/auto-import",
  "/api/oauth/zed/auto-import",
  "/api/oauth/minimax-code/lease",
  "/api/oauth/minimax-code-global/lease",
];

// Require auth, but allow through if requireLogin is disabled
const PROTECTED_API_PATHS = [
  "/api/settings",
  "/api/keys",
  "/api/providers",
  "/api/provider-nodes",
  "/api/proxy-pools",
  "/api/combos",
  "/api/models",
  "/api/usage",
  "/api/insights",
  "/api/sessions",
  "/api/probes",
  "/api/events",
  "/api/oauth",
  "/api/cloud",
  "/api/media-providers",
  "/api/pricing",
  "/api/tags",
  "/api/cli-tools",
  "/api/mcp",
  "/api/translator",
  "/api/tunnel",
];

// Routes that spawn child processes or read host secrets — restrict to localhost.
const LOCAL_ONLY_PATHS = [
  "/api/cli-tools/cowork-settings",
  "/api/cli-tools/antigravity-mitm",
  "/api/mcp/",
  "/api/tunnel/tailscale-install",
  "/api/tunnel/tailscale-enable",
  "/api/tunnel/tailscale-disable",
  "/api/tunnel/tailscale-check",
  "/api/tunnel/netbird-install",
  "/api/tunnel/netbird-enable",
  "/api/tunnel/netbird-disable",
  "/api/tunnel/enable",
  "/api/tunnel/disable",
  "/api/oauth/cursor/auto-import",
  "/api/oauth/kiro/auto-import",
  "/api/oauth/zed/auto-import",
  "/api/oauth/minimax-code/lease",
  "/api/oauth/minimax-code-global/lease",
  "/api/auth/reset-password",
  "/api/headroom/start",
  "/api/headroom/stop",
  "/api/headroom/proxy",
];

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

// Accepts a Host header, a URL hostname or a raw socket address. Splitting on the first
// colon only works for IPv4 and would reduce every IPv6 form to "", so a dual-stack
// listener handing back ::ffff:127.0.0.1 would not read as loopback.
function isLoopbackHostname(h) {
  if (!h) return false;
  let name = String(h).trim().toLowerCase();
  if (name.startsWith("[")) {
    const end = name.indexOf("]");
    if (end === -1) return false;
    name = name.slice(1, end);
  } else if (name.indexOf(":") !== -1 && name.indexOf(":") === name.lastIndexOf(":")) {
    name = name.slice(0, name.indexOf(":"));
  }
  if (name.startsWith("::ffff:")) name = name.slice(7);
  return LOOPBACK_HOSTS.has(name);
}

function isLoopbackPeer(request) {
  if (hasTrustedPeerHeaders(request)) {
    return isLoopbackHostname(request.headers.get("x-9r-real-ip"));
  }
  // Bare `next dev` forks its server, so the wrapper never loads and no peer address
  // reaches us. Host is spoofable, so this stays confined to development.
  if (process.env.NODE_ENV === "development") {
    return isLoopbackHostname(request.headers.get("host"));
  }
  return false;
}

export function isLocalRequest(request) {
  // Stamped by custom-server.js when forwarding headers exist: request came through
  // a reverse proxy, so the loopback socket is the proxy hop, not the end-user.
  if (request.headers.get("x-9r-via-proxy")) return false;
  if (!isLoopbackPeer(request)) return false;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (!isLoopbackHostname(new URL(origin).hostname)) return false;
    } catch { return false; }
  }
  return true;
}

function isPublicLlmApi(pathname) {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function extractApiKey(request) {
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) return authHeader.slice(7);
  const apiKeyHeader = request.headers.get("x-api-key");
  if (apiKeyHeader) return apiKeyHeader;
  const googleApiKeyHeader = request.headers.get("x-goog-api-key");
  if (googleApiKeyHeader) return googleApiKeyHeader;
  return request.nextUrl.searchParams?.get("key") || null;
}

async function hasValidApiKey(request) {
  const apiKey = extractApiKey(request);
  if (!apiKey) return false;
  return await validateApiKey(apiKey);
}

async function canAccessPublicLlmApi(request) {
  if (isLocalRequest(request)) return true;
  if (await hasValidCliToken(request)) return true;
  return await hasValidApiKey(request);
}

async function canAccessLocalOnlyRoute(request) {
  if (await hasValidCliToken(request)) return true;
  // Browser on host: loopback Host + Origin (blocks tunnel/CSRF) + auth (JWT or requireLogin=false)
  if (isLocalRequest(request) && await isAuthenticated(request)) return true;
  return false;
}

async function hasValidToken(request) {
  const token = request.cookies.get("auth_token")?.value;
  return await verifyDashboardAuthToken(token);
}

async function sessionRole(request) {
  const token = request.cookies.get("auth_token")?.value;
  if (!token) return null;
  const session = await getDashboardAuthSession(token);
  if (!session) return null;
  if (!session.userId) {
    return session.role === "user" || session.role === "operator" ? "invalid" : "admin";
  }
  const user = await getUserById(session.userId);
  if (!user || !user.isActive) return "invalid";
  if (user.role !== "admin" && user.loginEnabled === false) return "invalid";
  if ((Number(session.sv) || 0) !== (Number(user.sessionVersion) || 0)) return "invalid";
  return user.role === "admin" || user.role === "operator" ? user.role : "user";
}

function userApiAllowed(pathname) {
  if (pathname === "/api/auth/logout" || pathname === "/api/auth/status" || pathname === "/api/auth/login") return true;
  if (pathname === "/api/me" || pathname.startsWith("/api/me/")) return true;
  if (pathname === "/api/keys" || pathname.startsWith("/api/keys/")) return true;
  return false;
}

function userPageAllowed(pathname) {
  return pathname === "/dashboard/account" || pathname.startsWith("/dashboard/account/");
}

// Read settings directly from DB to avoid self-fetch deadlock in proxy
async function loadSettings() {
  try {
    return await getSettings();
  } catch {
    return null;
  }
}

// Login is mandatory unless the deployment explicitly opts out. A stored
// requireLogin=false (e.g. written before the switch was removed, or by a
// direct DB edit) counts as true without ALLOW_DISABLE_LOGIN, so a stale or
// tampered value can never open the dashboard.
export function loginRequired(settings) {
  if (!settings || settings.requireLogin !== false) return true;
  return process.env.ALLOW_DISABLE_LOGIN !== "true";
}

async function isAuthenticated(request) {
  if (await hasValidToken(request)) return true;
  const settings = await loadSettings();
  if (settings && !loginRequired(settings)) return true;
  return false;
}

function isPublicApi(pathname) {
  if (isPublicLlmApi(pathname)) return true;
  return PUBLIC_API_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// Shared with src/proxy.js — the mimo login branch must respect dashboard auth.
export { isAuthenticated };

export const __test__ = {
  isLocalRequest,
  isPublicLlmApi,
  extractApiKey,
  canAccessPublicLlmApi,
  canAccessLocalOnlyRoute,
};

// Rejected here, a request never reaches a handler. Without a record the error page
// stays empty while the client gets 429. The body is unread, so the model is unknown.
function recordRejection(apiKey, { status, message }) {
  recordRequestError({ provider: ROUTER_LIMIT_SOURCE, model: "-", apiKey, status: status === 403 ? 403 : 429, message });
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;

  // Public share pages and their API authenticate with the share secret, not a dashboard session.
  if (pathname === "/share" || pathname.startsWith("/share/")) return NextResponse.next();

  // Local-only gate for spawn-capable / host-secret routes.
  // Status GETs for MITM must remain reachable from the remote dashboard so
  // Docker hosts can show "MITM will not work here" instead of a bare 403.
  if (LOCAL_ONLY_PATHS.some((p) => pathname.startsWith(p))) {
    const role = await sessionRole(request);
    if (role === "user" || role === "operator" || role === "invalid") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const mitmStatusGet = (request.method || "GET").toUpperCase() === "GET" && pathname === "/api/cli-tools/antigravity-mitm";
    if (!mitmStatusGet && !(await canAccessLocalOnlyRoute(request))) {
      return NextResponse.json({ error: "Local only: CLI token required" }, { status: 403 });
    }
  }

  // Always protected - require valid JWT or local CLI token (machineId-based)
  if (ALWAYS_PROTECTED.some((p) => pathname.startsWith(p))) {
    if (await hasValidCliToken(request)) return NextResponse.next();
    const role = await sessionRole(request);
    if (role === "user" || role === "operator" || role === "invalid") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (role === "admin") return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (isPublicLlmApi(pathname)) {
    if (!(await canAccessPublicLlmApi(request))) {
      return NextResponse.json({ error: "API key required for remote API access" }, { status: 401 });
    }
    // Account lock and plan caps, once for every /v1 handler (video, TTS, ...),
    // not opt-in per handler.
    const apiKey = extractApiKey(request);
    const denial = await accessDenialForSecret(apiKey);
    if (denial) {
      recordRejection(apiKey, denial);
      return NextResponse.json({ error: { message: denial.message } }, { status: denial.status === 403 ? 403 : 429 });
    }
    const limited = await requestLimitDenial(apiKey);
    if (limited) {
      recordRejection(apiKey, limited);
      return NextResponse.json(
        { error: { message: limited.message } },
        { status: 429, headers: { "Retry-After": String(limited.retryAfter) } }
      );
    }
    return NextResponse.next();
  }

  // Deny-by-default for /api/* — public allow-list bypasses, everything else requires auth.
  if (pathname.startsWith("/api/")) {
    if (isPublicApi(pathname)) return NextResponse.next();
    if (await hasValidCliToken(request)) return NextResponse.next();
    const role = await sessionRole(request);
    if (role === "user") {
      if (userApiAllowed(pathname)) return NextResponse.next();
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (role === "operator") {
      if (operatorApiAllowed(pathname, request.method)) return NextResponse.next();
      return NextResponse.json({ error: "Your role does not allow this", message: "Your role does not allow this" }, { status: 403 });
    }
    if (role === "invalid") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (role === "admin" || await isAuthenticated(request)) return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Protect all dashboard routes
  if (pathname.startsWith("/dashboard")) {
    let requireLogin = true;
    let tunnelDashboardAccess = true;

    try {
      const settings = await loadSettings();
      if (settings) {
        requireLogin = loginRequired(settings);
        tunnelDashboardAccess = settings.tunnelDashboardAccess === true;

        // Block tunnel/tailscale access if disabled (redirect to login)
        if (!tunnelDashboardAccess) {
          const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();
          const tunnelHost = settings.tunnelUrl ? new URL(settings.tunnelUrl).hostname.toLowerCase() : "";
          const tailscaleHost = settings.tailscaleUrl ? new URL(settings.tailscaleUrl).hostname.toLowerCase() : "";
          const netbirdHost = settings.netbirdUrl ? new URL(settings.netbirdUrl).hostname.toLowerCase() : "";
          if ((tunnelHost && host === tunnelHost) || (tailscaleHost && host === tailscaleHost) || (netbirdHost && host === netbirdHost)) {
            return NextResponse.redirect(new URL("/login", request.url));
          }
        }
      }
    } catch {
      // On error, keep defaults (require login, block tunnel)
    }

    const role = await sessionRole(request);
    if (role === "invalid") return NextResponse.redirect(new URL("/login", request.url));
    if (role === "user") {
      if (!userPageAllowed(pathname)) {
        return NextResponse.redirect(new URL("/dashboard/account", request.url));
      }
      return NextResponse.next();
    }

    if (role === "operator") {
      if (operatorPageAllowed(pathname)) return NextResponse.next();
      return NextResponse.redirect(new URL(OPERATOR_HOME, request.url));
    }

    // If login not required, allow through
    if (!requireLogin) return NextResponse.next();

    // Verify JWT token
    const token = request.cookies.get("auth_token")?.value;
    if (token) {
      if (await verifyDashboardAuthToken(token)) {
        return NextResponse.next();
      } else {
        return NextResponse.redirect(new URL("/login", request.url));
      }
    }

    return NextResponse.redirect(new URL("/login", request.url));
  }

  if (pathname === "/" || pathname === "/landing" || pathname.startsWith("/landing/")) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}
