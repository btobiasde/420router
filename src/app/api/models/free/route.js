import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getCombos, getProviderConnections, getSettings } from "@/lib/localDb";
import { checkFreeModels, describeFreeModels, readStore, saveTestResult } from "@/lib/modelCatalog/freeModels.js";
import { webhooksOf } from "@/shared/services/resetAlertModel.js";
import { pingModelByKind } from "../test/ping";

export const dynamic = "force-dynamic";

const reply = (status, success, data, message = "") => NextResponse.json({ success, data, message }, { status });

async function describe() {
  const [combos, connections, settings] = await Promise.all([getCombos(), getProviderConnections(), getSettings()]);
  const data = describeFreeModels({ combos, connections, settings });
  return { ...data, alerts: { ...data.alerts, webhooks: webhooksOf(settings?.claudeDiscordAlerts).length } };
}

// GET /api/models/free - models without token price, and those that lost it lately
export async function GET() {
  if (!(await requireAdmin())) return reply(403, false, null, "Forbidden");
  try {
    return reply(200, true, await describe());
  } catch (error) {
    console.error("[FreeModels] load failed:", error);
    return reply(500, false, null, "Could not load the free models");
  }
}

// POST /api/models/free { action: "check" } reads the catalogs again,
// { action: "test", id } sends one short prompt to a listed model
export async function POST(request) {
  if (!(await requireAdmin())) return reply(403, false, null, "Forbidden");
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "check") {
      await checkFreeModels();
      return reply(200, true, await describe());
    }
    if (body?.action === "test") {
      if (typeof body.id !== "string" || !Object.hasOwn(readStore().models, body.id)) return reply(400, false, null, "Unknown model");
      const result = await pingModelByKind(body.id, "llm");
      if (!result.ok) console.warn(`[FreeModels] test of ${body.id} failed: ${result.error}`);
      return reply(200, true, saveTestResult(body.id, result));
    }
    return reply(400, false, null, "Unknown action");
  } catch (error) {
    console.error("[FreeModels] action failed:", error);
    return reply(500, false, null, body?.action === "test" ? "The test could not run" : "The check could not run");
  }
}
