import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { enableNetbird, parseManagementUrl, parseSetupKey, parseHostname } from "@/lib/tunnel";

export const dynamic = "force-dynamic";

export async function POST(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const setupKey = parseSetupKey(body.setupKey);
    const hostname = parseHostname(body.hostname);
    const managementUrl = parseManagementUrl(body.managementUrl);

    if (body.setupKey !== undefined && !setupKey) {
      return NextResponse.json({ success: false, data: null, message: "Invalid setup key" }, { status: 400 });
    }
    if (hostname === null) {
      return NextResponse.json({ success: false, data: null, message: "Invalid hostname" }, { status: 400 });
    }
    if (managementUrl === null) {
      return NextResponse.json({ success: false, data: null, message: "Invalid management URL" }, { status: 400 });
    }

    const data = await enableNetbird({ setupKey, hostname, managementUrl });
    return NextResponse.json({ success: data.success === true, data, message: data.success ? "NetBird connected" : (data.error || "NetBird not connected") });
  } catch (error) {
    console.error("NetBird enable error:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to enable NetBird" }, { status: 500 });
  }
}
