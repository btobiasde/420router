import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { getShareOrigin } from "@/lib/share/origin.js";
import { buildShareUrl, revealShareSecret } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const result = await revealShareSecret(id);
    if (result.error) return accessFail(result.error, result.status);
    return NextResponse.json(
      { success: true, data: { url: buildShareUrl(getShareOrigin(request), id, result.secret) }, message: "Share link loaded" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return accessError(error);
  }
}
