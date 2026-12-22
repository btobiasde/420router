import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { deletePlan, getPlanById, updatePlan } from "@/lib/db/repos/plansRepo.js";
import { parseLimits, parseName } from "@/lib/access/validate.js";
import { serializeTemplate } from "@/lib/access/accounts.js";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const existing = await getPlanById(id);
    if (!existing) return accessFail("Template not found", 404);
    const body = await request.json().catch(() => ({}));
    const patch = {};
    if (body?.name !== undefined) patch.name = parseName(body.name);
    if (body?.limits !== undefined) patch.limits = parseLimits(body.limits);
    const plan = await updatePlan(id, patch);
    if (!plan) return accessFail("Template not found", 404);
    return NextResponse.json({
      success: true,
      data: { template: serializeTemplate(plan) },
      message: "Template updated",
    });
  } catch (error) {
    return accessError(error);
  }
}

export async function DELETE(_request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const result = await deletePlan(id);
    if (!result.ok) return accessFail("Template not found", 404);
    return NextResponse.json({ success: true, data: { id }, message: "Template deleted" });
  } catch (error) {
    return accessError(error);
  }
}
