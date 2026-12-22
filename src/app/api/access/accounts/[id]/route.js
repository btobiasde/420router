import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { deleteAccount, updateAccount } from "@/lib/access/accounts.js";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const result = await updateAccount(id, body);
    if (result.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json({ success: true, data: { account: result.account }, message: "Account updated" });
  } catch (error) {
    return accessError(error);
  }
}

export async function DELETE(_request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const result = await deleteAccount(id);
    if (result.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json({ success: true, data: { id: result.id }, message: "Account deleted" });
  } catch (error) {
    return accessError(error);
  }
}
