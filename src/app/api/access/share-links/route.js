import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { getApiKeyById } from "@/lib/db/repos/apiKeysRepo.js";
import { getShareOrigin } from "@/lib/share/origin.js";
import {
  buildShareUrl,
  createShareLink,
  getActiveShareLinkMeta,
  listShareLinkItems,
} from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const apiKeyId = new URL(request.url).searchParams.get("apiKeyId") || "";
    if (!apiKeyId) {
      return NextResponse.json({ success: true, data: { items: await listShareLinkItems() }, message: "Share links loaded" });
    }
    const apiKey = await getApiKeyById(apiKeyId);
    if (!apiKey) return accessFail("Key not found", 404);
    const link = await getActiveShareLinkMeta(apiKey.id);
    return NextResponse.json({ success: true, data: { link }, message: "Share link loaded" });
  } catch (error) {
    return accessError(error);
  }
}

export async function POST(request) {
  const session = await requireAdmin();
  if (!session) return accessFail("Unauthorized", 401);
  try {
    const body = await request.json().catch(() => ({}));
    const result = await createShareLink(
      { apiKeyId: body?.apiKeyId, expiresInDays: body?.expiresInDays ?? null },
      { createdBy: session.userId || null }
    );
    if (result.error) return accessFail(result.error, result.status || 400);
    const origin = getShareOrigin(request);
    const url = buildShareUrl(origin, result.link.id, result.secret);
    return NextResponse.json(
      {
        success: true,
        data: { id: result.link.id, url, expiresAt: result.link.expiresAt || null },
        message: "Share link created",
      },
      { status: 201 }
    );
  } catch (error) {
    return accessError(error);
  }
}
