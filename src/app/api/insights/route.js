import { NextResponse } from "next/server";
import { getInsights, INSIGHT_PERIODS, DEFAULT_PERIOD } from "@/lib/insights/index.js";

export const dynamic = "force-dynamic";

const FILTER_MAX_LEN = 200;

function cleanParam(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s && s.length <= FILTER_MAX_LEN ? s : null;
}

// GET /api/insights?period=7d&provider=&connectionId=&model=
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const periodParam = searchParams.get("period") || DEFAULT_PERIOD;
    if (!INSIGHT_PERIODS[periodParam]) {
      return NextResponse.json(
        { success: false, data: null, message: `Unknown period. Use one of: ${Object.keys(INSIGHT_PERIODS).join(", ")}` },
        { status: 400 },
      );
    }
    const data = await getInsights({
      period: periodParam,
      provider: cleanParam(searchParams.get("provider")),
      connectionId: cleanParam(searchParams.get("connectionId")),
      model: cleanParam(searchParams.get("model")),
    });
    return NextResponse.json({ success: true, data, message: "ok" });
  } catch (error) {
    console.error("[insights] failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load insights" }, { status: 500 });
  }
}
