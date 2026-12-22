import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getPublicOrigin } from "@/lib/auth/oidc";
import {
  DISCORD_COOKIE_NAMES,
  exchangeDiscordCode,
  fetchDiscordUser,
  getDiscordConfig,
  isDiscordAdminId,
  isDiscordConfigured,
  pickDiscordDisplayName,
  safeStateEquals,
} from "@/lib/auth/discord";
import { setDashboardAuthCookie } from "@/lib/auth/dashboardSession";
import { getUserByDiscordId, getPrimaryAdmin, getUserById, setUserDiscordId, touchLastLogin } from "@/lib/db/repos/usersRepo.js";

function clearDiscordCookies(cookieStore) {
  cookieStore.delete(DISCORD_COOKIE_NAMES.state);
  cookieStore.delete(DISCORD_COOKIE_NAMES.verifier);
  cookieStore.delete(DISCORD_COOKIE_NAMES.link);
}

function loginError(request) {
  return NextResponse.redirect(new URL("/login?error=discord", getPublicOrigin(request)));
}

async function adminUser() {
  return getPrimaryAdmin();
}

export async function GET(request) {
  if (!(await isDiscordConfigured())) {
    return new NextResponse(null, { status: 404 });
  }
  const config = await getDiscordConfig();

  const cookieStore = await cookies();
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const storedState = cookieStore.get(DISCORD_COOKIE_NAMES.state)?.value;
  const codeVerifier = cookieStore.get(DISCORD_COOKIE_NAMES.verifier)?.value;
  const linkUserId = cookieStore.get(DISCORD_COOKIE_NAMES.link)?.value || null;

  if (!code || !state || !storedState || !codeVerifier || !safeStateEquals(storedState, state)) {
    clearDiscordCookies(cookieStore);
    return loginError(request);
  }

  const origin = getPublicOrigin(request);

  try {
    const tokenData = await exchangeDiscordCode({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code,
      redirectUri: `${origin}/api/auth/discord/callback`,
      codeVerifier,
    });
    const profile = await fetchDiscordUser(tokenData.access_token);
    const discordId = String(profile.id);

    clearDiscordCookies(cookieStore);

    if (linkUserId) {
      const owner = await getUserByDiscordId(discordId);
      const target = await getUserById(linkUserId);
      if (!target || !target.isActive || (owner && owner.id !== target.id)) {
        return NextResponse.redirect(new URL("/dashboard/profile?discord=conflict", origin));
      }
      await setUserDiscordId(target.id, discordId);
      return NextResponse.redirect(new URL("/dashboard/profile?discord=linked", origin));
    }

    const linked = await getUserByDiscordId(discordId);
    let user = null;
    if (linked && linked.isActive && (linked.role === "admin" || linked.loginEnabled !== false)) user = linked;

    if (!user) {
      if (!(await isDiscordAdminId(discordId))) return loginError(request);
      user = await adminUser();
      if (!user) return loginError(request);
    }

    await touchLastLogin(user.id);
    await setDashboardAuthCookie(cookieStore, request, {
      userId: user.id,
      sv: user.sessionVersion || 0,
      role: user.role,
      username: user.username,
      discord: true,
      discordId,
      discordName: pickDiscordDisplayName(profile),
    });

    return NextResponse.redirect(new URL("/dashboard", origin));
  } catch {
    clearDiscordCookies(cookieStore);
    return loginError(request);
  }
}
