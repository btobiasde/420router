import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { createKeyForAccount } from "@/lib/access/accounts.js";

export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const result = await createKeyForAccount(id, body);
    if (result.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json({ success: true, data: result, message: "Key created" }, { status: 201 });
  } catch (error) {
    return accessError(error);
  }
}
