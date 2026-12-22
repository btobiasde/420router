import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getPublicOrigin } from "@/lib/auth/oidc";
import {
  buildDiscordAuthorizationUrl,
  createDiscordState,
  createPkcePair,
  DISCORD_COOKIE_NAMES,
  getDiscordConfig,
  isDiscordConfigured,
} from "@/lib/auth/discord";
import { shouldUseSecureCookie } from "@/lib/auth/dashboardSession";

export async function GET(request) {
  if (!(await isDiscordConfigured())) {
    return new NextResponse(null, { status: 404 });
  }

  const config = await getDiscordConfig();
  const state = createDiscordState();
  const { verifier, challenge } = createPkcePair();
  const redirectUri = `${getPublicOrigin(request)}/api/auth/discord/callback`;
  const authUrl = buildDiscordAuthorizationUrl({
    clientId: config.clientId,
    redirectUri,
    state,
    codeChallenge: challenge,
  });

  const cookieStore = await cookies();
  const baseOptions = {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60,
  };
  cookieStore.set(DISCORD_COOKIE_NAMES.state, state, baseOptions);
  cookieStore.set(DISCORD_COOKIE_NAMES.verifier, verifier, baseOptions);

  return NextResponse.redirect(authUrl);
}
