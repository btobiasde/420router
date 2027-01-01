import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getFreeLimits } from "@/lib/modelCatalog/freeLimits.js";

export const dynamic = "force-dynamic";

const reply = (status, success, data, message = "") => NextResponse.json({ success, data, message }, { status });

// GET /api/models/free/limits?refresh=1 - free allowance per source, at most two minutes old
export async function GET(request) {
  if (!(await requireAdmin())) return reply(403, false, null, "Forbidden");
  try {
    return reply(200, true, await getFreeLimits({ force: new URL(request.url).searchParams.get("refresh") === "1" }));
  } catch (error) {
    console.error("[FreeModels] limits failed:", error);
    return reply(500, false, null, "Could not load the limits");
  }
}
