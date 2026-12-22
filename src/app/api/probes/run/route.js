import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { runProbeOnce, getProbeRunnerState, summarizeHost } from "@/lib/probes/runner.js";

export const dynamic = "force-dynamic";

// POST /api/probes/run  { connectionId? }
// Runs one probe round right now (the runner does the same every minute).
export async function POST(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    const connectionId = typeof body?.connectionId === "string" && body.connectionId.trim() ? body.connectionId.trim() : null;
    const rows = await runProbeOnce({ connectionId });
    return NextResponse.json({ success: true, data: { rows, state: getProbeRunnerState() }, message: `${rows.length} probe(s) run` });
  } catch (error) {
    console.error(`[probes/run] ${error?.message || error}`);
    return NextResponse.json({ success: false, data: null, message: "Probe run failed" }, { status: 500 });
  }
}

export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ success: true, data: { state: getProbeRunnerState(), host: summarizeHost() }, message: "ok" });
}
