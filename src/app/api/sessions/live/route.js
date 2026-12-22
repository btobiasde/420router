import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { ensureSessionStore } from "@/lib/db/repos/sessionsRepo.js";
import { getConnectionNamesById } from "@/lib/db/repos/connectionsRepo.js";
import { aggregateLiveUsage, clampMinutes } from "open-sse/services/liveUsage.js";
import { listSessions } from "open-sse/services/liveSessions.js";

export const dynamic = "force-dynamic";

const CACHE_MS = 1000;
const MAX_CACHE_ENTRIES = 8;
const cache = new Map();

export async function GET(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    const params = new URL(request.url).searchParams;
    const minutes = clampMinutes(params.get("minutes"));
    const connectionId = params.get("connectionId") || null;
    const nowMs = Date.now();
    const cacheKey = `${minutes}|${connectionId || ""}`;
    const cached = cache.get(cacheKey);
    if (cached && nowMs - cached.at < CACHE_MS) {
      return NextResponse.json({ success: true, data: cached.data, message: "ok" });
    }
    await ensureSessionStore();
    const connectionIds = [...new Set(listSessions({ includeInactive: true }).map((s) => s.connectionId).filter(Boolean))];
    let connectionsById = new Map();
    try {
      connectionsById = await getConnectionNamesById(connectionIds);
    } catch {
      connectionsById = new Map();
    }
    const data = aggregateLiveUsage({ minutes, connectionId, nowMs, connectionsById });
    cache.delete(cacheKey);
    cache.set(cacheKey, { at: nowMs, data });
    while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    return NextResponse.json({ success: true, data, message: "ok" });
  } catch (error) {
    console.error("[sessions/live] failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load live usage" }, { status: 500 });
  }
}
