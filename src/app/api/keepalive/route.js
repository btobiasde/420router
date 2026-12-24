import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getSettings, updateSettings } from "@/lib/localDb";
import { ensureKeepAlive } from "@/lib/keepAlive/setup.js";
import {
  normalizeKeepAliveSettings,
  keepAliveStatus,
  pingNow,
  keepWarm,
  stopKeepAlive,
  resumeKeepAlive,
} from "open-sse/services/cacheKeepAlive.js";

export const dynamic = "force-dynamic";

const MAX_KEY_LENGTH = 200;

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });
const ok = (data) => NextResponse.json({ success: true, data, message: "" });
const validKey = (key) => typeof key === "string" && key.length >= 1 && key.length <= MAX_KEY_LENGTH;
const isSettingsObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// GET /api/keepalive - prompt-cache keep-alive status
export async function GET() {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  ensureKeepAlive();
  try {
    return ok(await keepAliveStatus());
  } catch (error) {
    console.error("Error loading keep-alive status:", error);
    return fail("Could not load keep-alive status", 500);
  }
}

// POST /api/keepalive { action, ... } - settings, ping, keepWarm, stop, resume
export async function POST(request) {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  ensureKeepAlive();
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action === "settings" && !isSettingsObject(body.settings)) return fail("Invalid request", 400);
  if ((action === "ping" || action === "keepWarm" || action === "stop") && !validKey(body.key)) return fail("Invalid request", 400);
  if (action === "keepWarm" && typeof body.hours !== "number") return fail("Invalid request", 400);
  if (action === "stop" && body.stopped !== undefined && typeof body.stopped !== "boolean") return fail("Invalid request", 400);
  if (!["settings", "ping", "keepWarm", "stop", "resume"].includes(action)) return fail("Invalid request", 400);
  try {
    if (action === "settings") {
      const current = (await getSettings()).keepAlive;
      await updateSettings({ keepAlive: normalizeKeepAliveSettings({ ...current, ...body.settings }) });
      return ok(await keepAliveStatus());
    }
    if (action === "ping") {
      const result = await pingNow(body.key);
      return ok({ result, status: await keepAliveStatus() });
    }
    if (action === "keepWarm") {
      keepWarm(body.key, body.hours);
      return ok(await keepAliveStatus());
    }
    if (action === "stop") {
      stopKeepAlive(body.key, body.stopped ?? true);
      return ok(await keepAliveStatus());
    }
    resumeKeepAlive();
    return ok(await keepAliveStatus());
  } catch (error) {
    console.error("Error in keep-alive action:", error);
    return fail("Keep-alive action failed", 500);
  }
}
