import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { readSession } from "@/lib/auth/currentUser";
import { verifyDashboardPassword } from "@/lib/auth/dashboardSession";
import { updateSettings } from "@/lib/localDb";
import { getUserById, setUserPassword, verifyUserPassword } from "@/lib/db/repos/usersRepo.js";
import { parsePassword } from "@/lib/access/validate.js";
import { accessError } from "@/lib/access/http.js";

export const dynamic = "force-dynamic";

export async function POST(request) {
  const session = await readSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
    const newPassword = parsePassword(body?.newPassword);
    if (!currentPassword) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });

    if (session.role !== "admin") {
      const user = await getUserById(session.userId);
      if (!user || !user.isActive) {
        return NextResponse.json({ error: "Account disabled" }, { status: 403 });
      }
      const match = await verifyUserPassword(user.username, currentPassword);
      if (!match) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
      await setUserPassword(user.id, newPassword);
      return NextResponse.json({ success: true });
    }

    const dashboardOk = await verifyDashboardPassword(currentPassword);
    const namedOk = session.username
      ? await verifyUserPassword(session.username, currentPassword)
      : null;
    if (!dashboardOk && !namedOk) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }
    const hash = await bcrypt.hash(newPassword, 10);
    await updateSettings({ password: hash });
    if (session.userId) await setUserPassword(session.userId, newPassword);
    return NextResponse.json({ success: true });
  } catch (error) {
    return accessError(error);
  }
}
