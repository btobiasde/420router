import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { listAudit } from "@/lib/access/audit.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  if (!(await requireAdmin())) return accessFail("Forbidden", 403);
  try {
    const limit = request?.nextUrl?.searchParams?.get?.("limit")
      ?? (request?.url ? new URL(request.url).searchParams.get("limit") : null);
    const entries = await listAudit(limit || 50);
    return NextResponse.json({ success: true, data: { entries }, message: "Audit loaded" });
  } catch (error) {
    return accessError(error);
  }
}
