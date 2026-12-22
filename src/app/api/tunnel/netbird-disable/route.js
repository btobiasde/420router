import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { disableNetbird } from "@/lib/tunnel";

export const dynamic = "force-dynamic";

export async function POST() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const data = await disableNetbird();
    return NextResponse.json({ success: true, data, message: "NetBird disconnected" });
  } catch (error) {
    console.error("NetBird disable error:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to disable NetBird" }, { status: 500 });
  }
}
