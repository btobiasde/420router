import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { isDiscordConfigured } from "@/lib/auth/discord";
import { getUserById, setUserDiscordId } from "@/lib/db/repos/usersRepo.js";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function fail(status, message) {
  return NextResponse.json({ success: false, data: null, message }, { status, headers: NO_STORE_HEADERS });
}

export async function POST() {
  if (!(await isDiscordConfigured())) {
    return new NextResponse(null, { status: 404 });
  }

  const cookieStore = await cookies();
  const session = await getDashboardAuthSession(cookieStore.get("auth_token")?.value);
  if (!session?.userId) {
    return fail(401, "Unauthorized");
  }

  const user = await getUserById(session.userId);
  if (!user || !user.isActive) {
    return fail(401, "Unauthorized");
  }
  if (!user.discordId) {
    return fail(400, "No Discord account is linked");
  }

  const updated = await setUserDiscordId(user.id, null);
  if (!updated) {
    return fail(500, "Failed to unlink Discord account");
  }

  return NextResponse.json(
    { success: true, data: { discordLinked: false }, message: "Discord account unlinked" },
    { headers: NO_STORE_HEADERS }
  );
}
