import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getPublicOrigin } from "@/lib/auth/oidc";
import { shouldUseSecureCookie, getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import {
  buildDiscordAuthorizationUrl,
  createDiscordState,
  createPkcePair,
  DISCORD_COOKIE_NAMES,
  getDiscordConfig,
  isDiscordConfigured,
} from "@/lib/auth/discord";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function fail(status, message) {
  return NextResponse.json({ success: false, data: null, message }, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request) {
  if (!(await isDiscordConfigured())) {
    return new NextResponse(null, { status: 404 });
  }

  const cookieStore = await cookies();
  const session = await getDashboardAuthSession(cookieStore.get("auth_token")?.value);
  if (!session?.userId) {
    return fail(401, "Unauthorized");
  }

  const state = createDiscordState();
  const { verifier, challenge } = createPkcePair();
  const redirectUri = `${getPublicOrigin(request)}/api/auth/discord/callback`;
  const authUrl = buildDiscordAuthorizationUrl({
    clientId: (await getDiscordConfig()).clientId,
    redirectUri,
    state,
    codeChallenge: challenge,
  });

  const baseOptions = {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60,
  };
  cookieStore.set(DISCORD_COOKIE_NAMES.state, state, baseOptions);
  cookieStore.set(DISCORD_COOKIE_NAMES.verifier, verifier, baseOptions);
  cookieStore.set(DISCORD_COOKIE_NAMES.link, session.userId, baseOptions);

  return NextResponse.redirect(authUrl);
}
