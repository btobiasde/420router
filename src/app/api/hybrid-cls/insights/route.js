import { requireUsageViewer } from "@/lib/auth/currentUser";
import { CLS_PERIODS, getClsInsights } from "@/lib/db/repos/hybridClsRepo.js";
import { validModel } from "@/lib/hybridCls/protocol.js";

export const dynamic = "force-dynamic";

function reply(status, message, data = null) {
  return Response.json({ success: status === 200, data, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request) {
  try {
    if (!await requireUsageViewer()) return reply(403, "Usage access required.");
    const params = new URL(request.url).searchParams;
    const period = params.get("period") || "7d";
    const connectionId = params.get("connectionId");
    const model = params.get("model");
    if (!Object.hasOwn(CLS_PERIODS, period) || (connectionId && !/^[a-zA-Z0-9_-]{1,128}$/.test(connectionId))
      || (model && !validModel(model))) return reply(400, "Invalid period, connection or model.");
    return reply(200, "", await getClsInsights({ period, connectionId, model }));
  } catch {
    return reply(500, "Could not load Hybrid CLS insights.");
  }
}
