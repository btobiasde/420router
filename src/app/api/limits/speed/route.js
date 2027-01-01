import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getProviderConnections } from "@/lib/localDb";
import { SPEED_RANGES, speedOverTime } from "@/lib/limitSpeed.js";

export const dynamic = "force-dynamic";

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

// GET /api/limits/speed?provider=&range=1h|24h|7d&by=model|account
export async function GET(request) {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  const params = new URL(request.url).searchParams;
  const provider = params.get("provider") || "", range = params.get("range") || "24h", by = params.get("by") || "model";
  if (!provider || !Object.hasOwn(SPEED_RANGES, range) || !["model", "account"].includes(by)) return fail("Unknown provider, range or grouping", 400);
  try {
    const names = new Map((await getProviderConnections({ provider })).map((c) => [c.id, c.displayName || c.name || c.email || c.id.slice(0, 8)]));
    const data = await speedOverTime({ provider, range, by }, (id) => (by === "account" ? names.get(id) || "Deleted account" : id));
    return NextResponse.json({ success: true, data, message: "ok" });
  } catch (error) {
    console.error("[limits/speed] failed:", error);
    return fail("Failed to load the speed", 500);
  }
}
