import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { createManagedUser, listUsersAdmin } from "@/lib/access/userAdmin.js";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await requireAdmin())) return accessFail("Forbidden", 403);
  try {
    const users = await listUsersAdmin();
    return NextResponse.json({ success: true, data: { users }, message: "Users loaded" });
  } catch (error) {
    return accessError(error);
  }
}

export async function POST(request) {
  const session = await requireAdmin();
  if (!session) return accessFail("Forbidden", 403);
  try {
    const body = await request.json().catch(() => ({}));
    const result = await createManagedUser(body, session);
    if (result?.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json(
      { success: true, data: { user: result.user }, message: "User created" },
      { status: 201 }
    );
  } catch (error) {
    return accessError(error);
  }
}
