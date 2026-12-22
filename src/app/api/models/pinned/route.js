import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { updateSettings } from "@/lib/localDb";
import { cleanPinned, findUnavailable, PINNED_LIMIT, PINNED_ID_LENGTH } from "@/lib/modelCatalog/overview.js";

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

const isId = (id) => typeof id === "string" && id.trim().length > 0 && id.trim().length <= PINNED_ID_LENGTH;

// PUT /api/models/pinned { ids } - replace the pinned main models; [] returns to the automatic list
export async function PUT(request) {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  const body = await request.json().catch(() => null);
  const ids = body?.ids;
  if (!Array.isArray(ids) || !ids.every(isId)) return fail("ids must be a list of model ids", 400);
  if (new Set(ids.map((id) => id.trim())).size > PINNED_LIMIT) return fail(`You can pin at most ${PINNED_LIMIT} models`, 400);
  try {
    const pinned = cleanPinned(ids);
    await updateSettings({ pinnedModels: pinned });
    const unavailable = pinned.length ? await findUnavailable(pinned).catch(() => []) : [];
    return NextResponse.json({ success: true, data: { pinned, unavailable }, message: "" });
  } catch (error) {
    console.error("Error saving pinned models:", error);
    return fail("Could not save pinned models", 500);
  }
}
