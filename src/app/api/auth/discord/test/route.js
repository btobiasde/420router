import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getDiscordConfig, testDiscordCredentials } from "@/lib/auth/discord";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST() {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json(
      { success: false, data: null, message: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const config = await getDiscordConfig();
  if (!config.clientId || !config.clientSecret) {
    return NextResponse.json(
      { success: false, data: null, message: "Client ID and client secret are required" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const result = await testDiscordCredentials({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  });

  return NextResponse.json(
    { success: result.ok, data: { ok: result.ok, status: result.status }, message: result.message },
    { status: result.ok ? 200 : 400, headers: NO_STORE_HEADERS }
  );
}
