import { NextResponse } from "next/server";
import { readSession } from "@/lib/auth/currentUser";
import { getPrimaryAdmin, getUserById, getUserByUsername } from "@/lib/db/repos/usersRepo.js";
import { usageSnapshotForUser } from "@/lib/access/enforce.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await readSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let user = null;
  if (session.role !== "admin") {
    user = await getUserById(session.userId);
    if (!user || !user.isActive) {
      return NextResponse.json({ error: "Account disabled" }, { status: 403 });
    }
  } else if (session.userId) {
    user = await getUserById(session.userId);
  } else {
    user = (session.username && await getUserByUsername(session.username)) || await getPrimaryAdmin();
  }

  if (!user) {
    const snap = await usageSnapshotForUser(null);
    return NextResponse.json({
      user: { username: session.username || "admin", role: "admin", isActive: true },
      ...snap,
    });
  }

  const snap = await usageSnapshotForUser(user);
  return NextResponse.json({ user, ...snap });
}
