import { requireAdmin } from "@/lib/auth/currentUser";
import { clsControlState, updateClsControl } from "@/lib/hybridCls/control.js";
import { validHybridClsPolicy } from "@/shared/constants/hybridCls.js";

export const dynamic = "force-dynamic";
const MAX_CONTROL_BYTES = 4096;

function reply({ data = null, status = 200, message = "" }) {
  return Response.json({ success: status === 200, data, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function handle(request, operation) {
  try {
    if (!await requireAdmin()) return reply({ status: 403, message: "Administrator access required." });
    if (operation === "list") return reply({ data: await clsControlState() });
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")
      || request.headers.get("sec-fetch-site") === "cross-site" || Number(request.headers.get("content-length")) > MAX_CONTROL_BYTES) {
      return reply({ status: 400, message: "Invalid request." });
    }
    const body = await request.json().catch(() => null);
    if (typeof body?.connectionId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.connectionId)) {
      return reply({ status: 400, message: "Select a connection." });
    }
    const { connectionId, action, enabled, policy } = body;
    if (operation === "action") {
      if (!["status", "clear"].includes(action) || Object.keys(body).length !== 2) return reply({ status: 400, message: "Unknown action." });
      return reply(await updateClsControl({ connectionId, action }));
    }
    if (typeof enabled !== "boolean" || !validHybridClsPolicy(policy) || Object.keys(body).length !== 3) {
      return reply({ status: 400, message: "Check the policy values and chunk sizes." });
    }
    return reply(await updateClsControl({ connectionId, enabled, policy }));
  } catch {
    return reply({ status: 500, message: "Could not process Hybrid CLS settings." });
  }
}

export function GET(request) { return handle(request, "list"); }
export function POST(request) { return handle(request, "action"); }
export function PUT(request) { return handle(request, "save"); }
