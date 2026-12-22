import { NextResponse } from "next/server";
import { setModelAlias, deleteModelAlias } from "@/models";
import { listRules, invalidateInsights } from "@/lib/insights/index.js";
import { validateRule } from "@/lib/insights/rules.js";

export const dynamic = "force-dynamic";

function fail(message, status = 400) {
  return NextResponse.json({ success: false, data: null, message }, { status });
}

// GET /api/insights/rules
export async function GET() {
  try {
    return NextResponse.json({ success: true, data: await listRules(), message: "ok" });
  } catch (error) {
    console.error("[insights/rules] list failed:", error);
    return fail("Failed to load rules", 500);
  }
}

// PUT /api/insights/rules  { from, to }
export async function PUT(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return fail("Invalid JSON body");
  }
  const existing = await listRules().catch(() => []);
  const check = validateRule(body, existing);
  if (!check.ok) return fail(check.message);
  try {
    await setModelAlias(check.rule.from, check.rule.to);
    invalidateInsights();
    return NextResponse.json({ success: true, data: check.rule, message: "Rule saved" });
  } catch (error) {
    console.error("[insights/rules] save failed:", error);
    return fail("Failed to save rule", 500);
  }
}

// DELETE /api/insights/rules?from=<name>
export async function DELETE(request) {
  const from = new URL(request.url).searchParams.get("from");
  if (!from || !from.trim()) return fail("Parameter 'from' is required");
  try {
    await deleteModelAlias(from.trim());
    invalidateInsights();
    return NextResponse.json({ success: true, data: { from: from.trim() }, message: "Rule deleted" });
  } catch (error) {
    console.error("[insights/rules] delete failed:", error);
    return fail("Failed to delete rule", 500);
  }
}
