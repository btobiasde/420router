import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { installNetbird } from "@/lib/tunnel";
import { getCachedPassword, loadEncryptedPassword } from "@/mitm/manager";

export const dynamic = "force-dynamic";

export async function POST(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const sudoPassword = body.sudoPassword || getCachedPassword() || await loadEncryptedPassword() || "";
    const data = await installNetbird(sudoPassword);
    if (data?.manualUrl) {
      return NextResponse.json({ success: false, data, message: "Automatic install not supported on this platform" });
    }
    return NextResponse.json({ success: true, data, message: "NetBird installed" });
  } catch (error) {
    console.error("NetBird install error:", error);
    const message = error?.message === "Wrong sudo password" ? "Wrong sudo password" : "Failed to install NetBird";
    return NextResponse.json({ success: false, data: null, message }, { status: 500 });
  }
}
