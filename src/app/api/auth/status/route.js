import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSettings } from "@/lib/localDb";
import { isOidcConfigured } from "@/lib/auth/oidc";
import { isSamlConfigured } from "@/lib/auth/saml.js";
import { isDiscordConfigured } from "@/lib/auth/discord";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";

function ssoFlags(settings) {
  const authMode = settings.authMode || "password";
  const ssoEnabled = ["sso", "oidc", "saml", "both"].includes(authMode);
  const ssoType = settings.ssoType || (authMode === "saml" ? "saml" : "oidc");
  return {
    oidc: ssoEnabled && ssoType === "oidc" && isOidcConfigured(settings),
    saml: ssoEnabled && ssoType === "saml" && isSamlConfigured(settings),
  };
}

export async function GET() {
  try {
    const cookieStore = await cookies();
    const session = await getDashboardAuthSession(cookieStore.get("auth_token")?.value);

    if (!session) {
      const settings = await getSettings();
      return NextResponse.json({ authenticated: false, ...ssoFlags(settings), discord: await isDiscordConfigured() });
    }

    const oidcName = String(session?.oidcName || "").trim();
    const oidcEmail = String(session?.oidcEmail || "").trim();
    const samlName = String(session?.samlName || "").trim();
    const samlEmail = String(session?.samlEmail || "").trim();
    const discordName = String(session?.discordName || "").trim();
    const role = session.userId && ["user", "operator"].includes(session.role) ? session.role : "admin";
    const username = String(session.username || "").trim();

    return NextResponse.json({
      authenticated: true,
      displayName: username || samlName || samlEmail || oidcName || oidcEmail || discordName || "",
      role,
      username: username || null,
      loginMethod: session?.saml ? "SAML" : session?.oidc ? "OIDC" : session?.discord ? "Discord" : "Password",
      oidcName: oidcName || null,
      oidcEmail: oidcEmail || null,
      oidcLogin: !!session?.oidc,
      samlName: samlName || null,
      samlEmail: samlEmail || null,
      samlLogin: !!session?.saml,
      discordName: discordName || null,
      discordLogin: !!session?.discord,
    });
  } catch {
    return NextResponse.json({ authenticated: false, requireLogin: true, oidc: false, saml: false, discord: false });
  }
}
