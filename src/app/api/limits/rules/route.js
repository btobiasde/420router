import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getComboByName } from "@/lib/localDb";
import { leadsBack, removeLimitRule, saveLimitRule } from "@/lib/limitRules.js";
import { normalizeLimitRule } from "@/shared/utils/limitRuleModel.js";
import { getModelInfo } from "@/sse/services/model.js";

export const dynamic = "force-dynamic";

const MAX_NESTING = 4;
const fail = (message, status = 400) => NextResponse.json({ success: false, data: null, message }, { status });

// Every provider and model a name can end at, through combos as well.
async function targetsOf(name, depth = 0) {
  const info = await getModelInfo(name);
  if (info?.provider) return [{ provider: info.provider, model: info.model }];
  const combo = depth < MAX_NESTING ? await getComboByName(name) : null;
  return combo ? (await Promise.all((combo.models || []).map((model) => targetsOf(model, depth + 1)))).flat() : [];
}

// PUT /api/limits/rules { provider, model, maxEffort?, to?, until?, onReset? }
export async function PUT(request) {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  const check = normalizeLimitRule(await request.json().catch(() => null));
  if (!check.ok) return fail(check.message);
  const { rule } = check;
  try {
    if (rule.to) {
      if (!(await targetsOf(rule.to)).length) return fail("The target model does not exist");
      if (await leadsBack(rule, targetsOf)) return fail("This target uses the same model again. Choose another one.");
    }
    await saveLimitRule(rule);
    return NextResponse.json({ success: true, data: rule, message: "Rule saved" });
  } catch (error) {
    console.error("[limits/rules] save failed:", error);
    return fail("Failed to save the rule", 500);
  }
}

// DELETE /api/limits/rules?provider=&model=
export async function DELETE(request) {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  const params = new URL(request.url).searchParams;
  const provider = params.get("provider")?.trim(), model = params.get("model")?.trim();
  if (!provider || !model) return fail("Choose a model");
  try {
    await removeLimitRule(provider, model);
    return NextResponse.json({ success: true, data: { provider, model }, message: "Rule removed" });
  } catch (error) {
    console.error("[limits/rules] delete failed:", error);
    return fail("Failed to remove the rule", 500);
  }
}
