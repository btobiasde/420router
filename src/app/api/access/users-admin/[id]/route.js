import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { deleteManagedUser, updateManagedUser } from "@/lib/access/userAdmin.js";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  const session = await requireAdmin();
  if (!session) return accessFail("Forbidden", 403);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const result = await updateManagedUser(id, body, session);
    if (result?.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json({ success: true, data: { user: result.user }, message: "User updated" });
  } catch (error) {
    return accessError(error);
  }
}

export async function DELETE(_request, { params }) {
  const session = await requireAdmin();
  if (!session) return accessFail("Forbidden", 403);
  try {
    const { id } = await params;
    const result = await deleteManagedUser(id, session);
    if (result?.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json({ success: true, data: { id: result.id }, message: "User deleted" });
  } catch (error) {
    return accessError(error);
  }
}
