import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { changeShareLinkExpiry, revokeShareLinkById } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!body || !Object.hasOwn(body, "expiresInDays")) return accessFail("expiresInDays is required", 400);
    const result = await changeShareLinkExpiry(id, body.expiresInDays);
    if (result.error) return accessFail(result.error, result.status);
    return NextResponse.json({ success: true, data: { link: result.link }, message: "Expiry changed" });
  } catch (error) {
    return accessError(error);
  }
}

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
