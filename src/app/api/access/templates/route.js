import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { createPlan } from "@/lib/db/repos/plansRepo.js";
import { parseLimits, parseName } from "@/lib/access/validate.js";
import { listTemplates, serializeTemplate } from "@/lib/access/accounts.js";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const templates = await listTemplates();
    return NextResponse.json({ success: true, data: { templates }, message: "Templates loaded" });
  } catch (error) {
    return accessError(error);
  }
}

export async function POST(request) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const body = await request.json().catch(() => ({}));
    const plan = await createPlan({
      name: parseName(body?.name),
      limits: parseLimits(body?.limits ?? null),
    });
    return NextResponse.json(
      { success: true, data: { template: serializeTemplate(plan) }, message: "Template created" },
      { status: 201 }
    );
  } catch (error) {
    return accessError(error);
  }
}
