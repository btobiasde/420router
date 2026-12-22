import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getModelsOverview } from "@/lib/modelCatalog/overview.js";

export const dynamic = "force-dynamic";

// GET /api/models/overview - main models, new releases and every routable id (?all=1 adds providers without account)
export async function GET(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    const all = new URL(request.url).searchParams.get("all") === "1";
    return NextResponse.json({ success: true, data: await getModelsOverview({ all }), message: "" });
  } catch (error) {
    console.error("Error building models overview:", error);
    return NextResponse.json({ success: false, data: null, message: "Could not load models" }, { status: 500 });
  }
}
