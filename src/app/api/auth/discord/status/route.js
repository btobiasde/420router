import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { isDiscordConfigured } from "@/lib/auth/discord";
import { getUserById } from "@/lib/db/repos/usersRepo.js";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  const available = await isDiscordConfigured();
  const cookieStore = await cookies();
  const session = await getDashboardAuthSession(cookieStore.get("auth_token")?.value);
  let discordId = null;

  if (session?.userId) {
    const user = await getUserById(session.userId);
    discordId = user?.discordId || null;
  }

  return NextResponse.json(
    { success: true, data: { available, linked: !!discordId, discordId }, message: "" },
    { headers: NO_STORE_HEADERS }
  );
}
