import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getProviderConnectionById, updateProviderConnection } from "@/lib/localDb";
import { toProviderConnectionResponse } from "@/lib/providerConnectionResponse";
import { getWeeklyReading, RESERVE_PROVIDERS, scheduleFields } from "@/lib/accountSchedule/state.js";
import { readWeeklyUsage } from "@/lib/accountSchedule/poller.js";
import { validateUsageSchedule } from "@/shared/services/accountSchedule.js";

export const dynamic = "force-dynamic";

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

function payload(connection, reading) {
  return {
    connection: { ...toProviderConnectionResponse(connection), ...scheduleFields(connection) },
    reserveSupported: RESERVE_PROVIDERS.has(connection.provider),
    weekly: reading && {
      usedPercent: reading.utilization,
      resetsAt: reading.resetsAtMs ? new Date(reading.resetsAtMs).toISOString() : null,
    },
  };
}

async function load(params) {
  if (!(await requireAdmin())) return { error: fail("Forbidden", 403) };
  const connection = await getProviderConnectionById((await params).id);
  return connection ? { connection } : { error: fail("Account not found", 404) };
}

export async function GET(request, { params }) {
  try {
    const { connection, error } = await load(params);
    if (error) return error;
    let reading = getWeeklyReading(connection.id);
    if (!reading && RESERVE_PROVIDERS.has(connection.provider)) reading = (await readWeeklyUsage(connection)).reading;
    return NextResponse.json({ success: true, data: payload(connection, reading), message: "" });
  } catch (error) {
    console.error("[providers/schedule] load failed:", error);
    return fail("Failed to load usage hours", 500);
  }
}

export async function PUT(request, { params }) {
  try {
    const { connection, error } = await load(params);
    if (error) return error;
    const checked = validateUsageSchedule(await request.json().catch(() => null));
    if (!checked.ok) return fail(checked.message, 400);
    const { enabled, reserve } = checked.value;
    let reading = getWeeklyReading(connection.id);
    if (enabled && reserve.enabled) {
      const noLimit = "This account reports no weekly limit, so nothing can be kept for the owner";
      if (!RESERVE_PROVIDERS.has(connection.provider)) return fail(noLimit, 400);
      const result = await readWeeklyUsage(connection);
      if (result.hasWeeklyLimit === false) return fail(noLimit, 400);
      reading = result.reading || reading;
    }
    const updated = await updateProviderConnection(connection.id, { usageSchedule: checked.value });
    if (!updated) return fail("Account not found", 404);
    return NextResponse.json({ success: true, data: payload(updated, reading), message: "Usage hours saved" });
  } catch (error) {
    console.error("[providers/schedule] save failed:", error);
    return fail("Failed to save usage hours", 500);
  }
}
