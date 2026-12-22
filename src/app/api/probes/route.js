import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getProbes } from "@/lib/probes/index.js";
import { getProbeRunnerState, summarizeHost } from "@/lib/probes/runner.js";

export const dynamic = "force-dynamic";

// GET /api/probes?connectionId=
export async function GET(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const raw = searchParams.get("connectionId");
    const connectionId = raw && raw.trim() && raw.trim().length <= 200 ? raw.trim() : null;
    const data = await getProbes({ connectionId });
    return NextResponse.json({
      success: true,
      data: { ...data, runner: getProbeRunnerState(), host: summarizeHost() },
      message: "ok",
    });
  } catch (error) {
    console.error(`[probes] ${error?.message || error}`);
    return NextResponse.json({ success: false, data: null, message: "Failed to load probes" }, { status: 500 });
  }
}
