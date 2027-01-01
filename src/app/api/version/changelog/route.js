import { NextResponse } from "next/server";
import { readSession } from "@/lib/auth/currentUser";
import { getAppVersion } from "@/lib/db/version.js";
import { isLegacyVersion, readChangelog } from "@/lib/changelog";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

function readInt(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export async function GET(request) {
  const session = await readSession();
  if (!session) return fail("Unauthorized", 401);
  try {
    const params = request?.nextUrl?.searchParams ?? new URL(request.url).searchParams;
    const limit = Math.min(Math.max(readInt(params.get("limit"), DEFAULT_LIMIT), 1), MAX_LIMIT);
    const offset = Math.max(readInt(params.get("offset"), 0), 0);
    const all = readChangelog();
    const total = all.length;
    const versions = all.slice(offset, offset + limit).map((entry) => ({
      ...entry,
      legacy: isLegacyVersion(entry.version),
    }));
    return NextResponse.json({
      success: true,
      data: { current: getAppVersion(), versions, total, limit, offset },
      message: "",
    });
  } catch (error) {
    console.log("Error loading changelog:", error);
    return fail("Could not load the changelog", 500);
  }
}
