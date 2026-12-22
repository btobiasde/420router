import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { updateAccount } from "@/lib/access/accounts.js";
import { accessError, accessFail } from "@/lib/access/http.js";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const result = await updateAccount(id, body);
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status || 400 });
    return NextResponse.json({ user: result.account });
  } catch (error) {
    return accessError(error);
  }
}
