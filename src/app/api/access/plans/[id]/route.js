import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { deletePlan, getPlanById, updatePlan } from "@/lib/db/repos/plansRepo.js";
import { parseLimits, parseName, parseProviderLimits, parseTokenLimit } from "@/lib/access/validate.js";
import { serializeTemplate } from "@/lib/access/accounts.js";
import { accessError, accessFail } from "@/lib/access/http.js";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { id } = await params;
    const existing = await getPlanById(id);
    if (!existing) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
    const body = await request.json().catch(() => ({}));
    const patch = {};
    if (body?.name !== undefined) patch.name = parseName(body.name);
    if (body?.tokenLimit !== undefined) patch.tokenLimit = parseTokenLimit(body.tokenLimit);
    if (body?.providerLimits !== undefined) patch.providerLimits = parseProviderLimits(body.providerLimits);
    if (body?.limits !== undefined) patch.limits = parseLimits(body.limits);
    const plan = await updatePlan(id, patch);
    if (!plan) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
    return NextResponse.json({ plan: serializeTemplate(plan) });
  } catch (error) {
    return accessError(error);
  }
}

export async function DELETE(_request, { params }) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  const { id } = await params;
  try {
    const result = await deletePlan(id);
    if (!result.ok) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
    return NextResponse.json({ message: "Plan deleted" });
  } catch (error) {
    return accessError(error);
  }
}
