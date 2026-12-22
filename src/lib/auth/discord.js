import crypto from "node:crypto";
import { getSettings } from "@/lib/db/repos/settingsRepo.js";

export function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export const DISCORD_AUTHORIZE_ENDPOINT = "https://discord.com/api/oauth2/authorize";
export const DISCORD_TOKEN_ENDPOINT = "https://discord.com/api/oauth2/token";
export const DISCORD_USER_ENDPOINT = "https://discord.com/api/users/@me";
export const DISCORD_SCOPE = "identify";

export const DISCORD_COOKIE_NAMES = {
  state: "discord_state",
  verifier: "discord_code_verifier",
  link: "discord_link",
};

export const DISCORD_ID_PATTERN = /^\d{17,20}$/;

function envValue(name) {
  return (process.env[name] || "").trim();
}

export function normalizeDiscordAdminIds(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[\s,]+/);
  const ids = [];
  for (const entry of list) {
    const id = String(entry ?? "").trim();
    if (!id) continue;
    if (!DISCORD_ID_PATTERN.test(id)) throw new Error(`Invalid Discord ID: ${id}`);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

// Read path: a malformed stored value must never break login or status, so it is dropped.
function validateAdminIds(value) {
  try {
    return normalizeDiscordAdminIds(value);
  } catch {
    return [];
  }
}

// Env vars win over stored settings; the UI shows their source.
export async function getDiscordConfig() {
  const settings = await getSettings();
  const env = {
    clientId: !!envValue("DISCORD_CLIENT_ID"),
    clientSecret: !!envValue("DISCORD_CLIENT_SECRET"),
    adminIds: !!envValue("DISCORD_ADMIN_IDS"),
  };
  const storedAdminIds = Array.isArray(settings.discordAdminIds) ? settings.discordAdminIds : [];
  const adminIds = validateAdminIds(env.adminIds ? envValue("DISCORD_ADMIN_IDS") : storedAdminIds);
  let enabled = settings.discordEnabled === true;
  if (env.clientId || env.clientSecret) enabled = true;
  return {
    enabled,
    clientId: env.clientId ? envValue("DISCORD_CLIENT_ID") : String(settings.discordClientId || "").trim(),
    clientSecret: env.clientSecret ? envValue("DISCORD_CLIENT_SECRET") : String(settings.discordClientSecret || "").trim(),
    adminIds,
    env,
  };
}

export async function isDiscordConfigured() {
  const config = await getDiscordConfig();
  return !!(config.enabled && config.clientId && config.clientSecret);
}

export async function isDiscordAdminId(discordId) {
  const id = String(discordId || "").trim();
  if (!id) return false;
  const config = await getDiscordConfig();
  return config.adminIds.includes(id);
}

export function createDiscordState() {
  return crypto.randomBytes(16).toString("base64url");
}

export function safeStateEquals(expected, received) {
  const a = Buffer.from(String(expected || ""));
  const b = Buffer.from(String(received || ""));
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildDiscordAuthorizationUrl({ clientId, redirectUri, state, codeChallenge }) {
  const url = new URL(DISCORD_AUTHORIZE_ENDPOINT);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", DISCORD_SCOPE);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeDiscordCode({ clientId, clientSecret, code, redirectUri, codeVerifier }) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });

  const res = await fetch(DISCORD_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(`Discord token exchange failed (${res.status})`);
  }
  return data;
}

export async function fetchDiscordUser(accessToken) {
  const res = await fetch(DISCORD_USER_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    throw new Error(`Discord user request failed (${res.status})`);
  }
  return data;
}

// Only proves the client credentials; it does not need a user or scopes.
export async function testDiscordCredentials({ clientId, clientSecret }) {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
    scope: DISCORD_SCOPE,
  });
  const res = await fetch(DISCORD_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, status: res.status, message: data?.error_description || data?.error || "Discord rejected the credentials" };
  }
  return { ok: true, status: res.status, message: "Discord accepted the client credentials" };
}

export function pickDiscordDisplayName(profile = {}) {
  const username = String(profile.username || "").trim();
  if (username) return profile.discriminator && profile.discriminator !== "0" ? `${username}#${profile.discriminator}` : username;
  return String(profile.global_name || "").trim() || "Discord user";
}
