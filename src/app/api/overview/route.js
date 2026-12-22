import { statfs } from "node:fs/promises";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getAdapter } from "@/lib/db/driver.js";
import { DATA_DIR } from "@/lib/dataDir.js";
import { loadDisplayNames } from "@/lib/overview/names.js";
import { buildOverview } from "@/lib/overview/index.js";

export const dynamic = "force-dynamic";

const CACHE_MS = 10 * 1000;
const cache = { at: 0, data: null };

async function diskUsage() {
  try {
    const s = await statfs(DATA_DIR);
    return { usedRatio: 1 - s.bavail / s.blocks, freeBytes: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    const nowMs = Date.now();
    if (!cache.data || nowMs - cache.at > CACHE_MS) {
      const [db, names, disk] = await Promise.all([getAdapter(), loadDisplayNames(), diskUsage()]);
      cache.data = buildOverview(db, names, { disk, nowMs });
      cache.at = nowMs;
    }
    return NextResponse.json({ success: true, data: cache.data, message: "" });
  } catch (error) {
    console.error("[overview] failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load the overview" }, { status: 500 });
  }
}
