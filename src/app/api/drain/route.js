import { NextResponse } from "next/server";
import { startDrain, drainStatus } from "open-sse/services/liveSessions.js";
import { hasDrainToken } from "@/lib/auth/drainToken.js";

export const dynamic = "force-dynamic";

// Used by the deploy switch on the host (zero-downtime update): the old
// container is told to drain, finishes its open streams, and is stopped once
// in-flight reaches 0. Auth: DRAIN_TOKEN from the environment, sent as
// x-drain-token. Without DRAIN_TOKEN the route is disabled.

export async function GET(request) {
  if (!hasDrainToken(request)) return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ success: true, data: drainStatus(), message: "ok" });
}

export async function POST(request) {
  if (!hasDrainToken(request)) return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  const status = startDrain();
  console.log(`[DRAIN] started, ${status.inFlight} request(s) in flight`);
  return NextResponse.json({ success: true, data: status, message: "Draining" });
}
