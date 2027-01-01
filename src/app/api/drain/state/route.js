import { NextResponse } from "next/server";
import { exportMemory } from "open-sse/services/handover.js";
import { hasDrainToken } from "@/lib/auth/drainToken.js";

export const dynamic = "force-dynamic";

// The next container reads the conversation memory here before it takes traffic.
// This is conversation content: container to container only, never through the proxy.
// custom-server.js marks proxied requests; x-forwarded-for is set by Next.js on every one.
export async function GET(request) {
  if (!hasDrainToken(request) || request.headers.get("x-9r-via-proxy")) {
    return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  }
  const lines = exportMemory();
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    pull(controller) {
      const { done, value } = lines.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
  }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
