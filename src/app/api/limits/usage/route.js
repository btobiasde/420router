import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getApiKeys } from "@/lib/localDb";
import { getLimitUsage } from "@/lib/limitUsage.js";
import { listLimitRules } from "@/lib/limitRules.js";
import { speedByProvider } from "@/lib/limitSpeed.js";

export const dynamic = "force-dynamic";

// GET /api/limits/usage - what used up each provider in the last 24 hours, its speed and the rules in force
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  try {
    const keys = await getApiKeys();
    const [providers, rules, speed] = await Promise.all([getLimitUsage(new Map(keys.map((key) => [key.key, key.name || "Unnamed key"]))), listLimitRules(), speedByProvider()]);
    return NextResponse.json({ success: true, data: { providers, rules, speed }, message: "ok" });
  } catch (error) {
    console.error("[limits/usage] failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load what uses the limits" }, { status: 500 });
  }
}
