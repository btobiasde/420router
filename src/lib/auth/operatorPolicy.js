// Operator: a login that may see usage and combos and add providers. Everything
// that is not listed here is forbidden, so a new route stays closed by default.

export const OPERATOR_HOME = "/dashboard/usage";

const ID = "[^/]+";
const route = (methods, pattern) => ({ methods, regex: new RegExp(`^${pattern}/?$`) });

const API_RULES = [
  route(["GET"], "/api/auth/status"),
  route(["POST"], "/api/auth/(?:login|logout)"),
  route(["GET"], "/api/me"),
  route(["POST"], "/api/me/password"),

  route(["GET"], "/api/usage/(?:stats|chart|providers|providers-insights|request-details|request-logs|logs|stream|errors)"),
  // Read-only quota for a single account on the Limits page. The named usage
  // routes above are excluded so only a bare connection id matches; the
  // claude-reset/codex-reset-credits sub-routes keep their own path segment and
  // stay admin-only (POST).
  route(["GET"], `/api/usage/(?!stats|chart|providers|providers-insights|request-details|request-logs|logs|stream|errors|history)${ID}`),
  route(["GET"], "/api/insights(?:/limits)?"),
  route(["GET"], "/api/hybrid-cls/insights"),

  route(["GET"], "/api/combos"),
  route(["GET"], `/api/combos/(?!presets|upgrades|status)${ID}`),

  route(["GET", "POST"], "/api/providers"),
  route(["GET"], "/api/providers/(?:client|suggested-models|kilo/free-models)"),
  route(["POST"], "/api/providers/validate"),
  route(["GET"], `/api/providers/(?!web-login|test-batch|validate)${ID}`),
  route(["GET"], `/api/providers/${ID}/models`),
  route(["POST"], `/api/providers/${ID}/test`),
  route(["GET", "POST"], "/api/provider-nodes"),
  route(["POST"], "/api/provider-nodes/validate"),
  route(["GET"], "/api/models(?:/(?:alias|custom|disabled|availability))?"),

  // Sign-in flows only. GitLab and Trae are left out because their flows take a
  // server address from the caller; bulk, import and desktop-lease routes stay with admins.
  route(["GET"], "/api/oauth/(?!(?:gitlab|trae)/)[a-z0-9-]+/(?:authorize|device-code|start-proxy|stop-proxy|poll-status)"),
  route(["POST"], "/api/oauth/(?!(?:gitlab|trae)/)[a-z0-9-]+/(?:exchange|poll|register-session|manual-code)"),
];

const PAGE_RULES = [
  /^\/dashboard\/usage\/?$/,
  /^\/dashboard\/combos\/?$/,
  /^\/dashboard\/providers(?:\/[^/]+)?\/?$/,
  /^\/dashboard\/limits\/?$/,
  /^\/dashboard\/account\/?$/,
];

export function operatorApiAllowed(pathname, method = "GET") {
  const verb = String(method || "GET").toUpperCase();
  const effective = verb === "HEAD" ? "GET" : verb;
  return API_RULES.some((rule) => rule.methods.includes(effective) && rule.regex.test(pathname));
}

export function operatorPageAllowed(pathname) {
  return PAGE_RULES.some((regex) => regex.test(pathname));
}
