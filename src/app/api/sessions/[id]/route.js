import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { ensureSessionStore } from "@/lib/db/repos/sessionsRepo.js";
import { getSession, summarizeTimings } from "open-sse/services/liveSessions.js";

export const dynamic = "force-dynamic";

// GET /api/sessions/:id - one session with its recent per-request timings
export async function GET(_request, { params }) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    await ensureSessionStore();
    const { id } = await params;
    const s = getSession(decodeURIComponent(id));
    if (!s) return NextResponse.json({ success: false, data: null, message: "Session not found" }, { status: 404 });
    const { clientSessionId, timings, ...rest } = s;
    return NextResponse.json({
      success: true,
      data: { ...rest, timings: [...(timings || [])].reverse(), speed: summarizeTimings(timings) },
      message: "ok",
    });
  } catch (error) {
    console.error("[sessions] detail failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load session" }, { status: 500 });
  }
}
