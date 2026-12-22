import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getNetbirdTunnelStatus } from "@/lib/tunnel";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const data = await getNetbirdTunnelStatus();
    return NextResponse.json({ success: true, data, message: "NetBird status loaded" });
  } catch (error) {
    console.error("NetBird status error:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to read NetBird status" }, { status: 500 });
  }
}
