import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { revokeShareLinkById } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function DELETE(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const revoked = await revokeShareLinkById(id);
    if (!revoked) return accessFail("Share link not found", 404);
    return NextResponse.json({ success: true, data: { id, revoked: true }, message: "Share link revoked" });
  } catch (error) {
    return accessError(error);
  }
}
