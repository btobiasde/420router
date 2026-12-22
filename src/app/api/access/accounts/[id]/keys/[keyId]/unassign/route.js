import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { unassignKey } from "@/lib/access/accounts.js";

export const dynamic = "force-dynamic";

export async function POST(_request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id, keyId } = await params;
    const result = await unassignKey(id, keyId);
    if (result.error) return accessFail(result.error, result.status || 400);
    return NextResponse.json({ success: true, data: result, message: "Key removed from account" });
  } catch (error) {
    return accessError(error);
  }
}
