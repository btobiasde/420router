import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { createPlan } from "@/lib/db/repos/plansRepo.js";
import { listTemplates, serializeTemplate } from "@/lib/access/accounts.js";
import { parseLimits, parseName, parseProviderLimits, parseTokenLimit } from "@/lib/access/validate.js";
import { accessError, accessFail } from "@/lib/access/http.js";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    return NextResponse.json({ plans: await listTemplates() });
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
      tokenLimit: parseTokenLimit(body?.tokenLimit),
      providerLimits: parseProviderLimits(body?.providerLimits),
      limits: body?.limits !== undefined ? parseLimits(body.limits) : null,
    });
    return NextResponse.json({ plan: serializeTemplate(plan) }, { status: 201 });
  } catch (error) {
    return accessError(error);
  }
}
