import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { startDrain, drainStatus } from "open-sse/services/liveSessions.js";

export const dynamic = "force-dynamic";

// Used by the deploy switch on the host (zero-downtime update): the old
// container is told to drain, finishes its open streams, and is stopped once
// in-flight reaches 0. Auth: DRAIN_TOKEN from the environment, sent as
// x-drain-token. Without DRAIN_TOKEN the route is disabled.

function authorized(request) {
  const expected = process.env.DRAIN_TOKEN || "";
  const got = request.headers.get("x-drain-token") || "";
  if (!expected || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export async function GET(request) {
  if (!authorized(request)) return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ success: true, data: drainStatus(), message: "ok" });
}

export async function POST(request) {
  if (!authorized(request)) return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  const status = startDrain();
  console.log(`[DRAIN] started, ${status.inFlight} request(s) in flight`);
  return NextResponse.json({ success: true, data: status, message: "Draining" });
}
