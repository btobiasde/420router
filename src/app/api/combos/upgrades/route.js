import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getSettings, updateSettings } from "@/lib/localDb";
import { getUpgradeSuggestions } from "@/lib/modelCatalog/upgrades.js";

export const dynamic = "force-dynamic";

const MAX_IGNORED = 200;
const MAX_KEY_LENGTH = 300;

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

const readIgnored = (settings) => (Array.isArray(settings?.ignoredModelUpgrades) ? settings.ignoredModelUpgrades.filter((key) => typeof key === "string") : []);

// GET /api/combos/upgrades - combo members and aliases with a newer model or a gone one
export async function GET() {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  try {
    return NextResponse.json({ success: true, data: await getUpgradeSuggestions(), message: "" });
  } catch (error) {
    console.error("Error building model upgrades:", error);
    return fail("Could not load model updates", 500);
  }
}

// POST /api/combos/upgrades { key, ignored } - hide or show one suggestion
export async function POST(request) {
  if (!(await requireAdmin())) return fail("Forbidden", 403);
  const body = await request.json().catch(() => null);
  const key = body?.key;
  const ignored = body?.ignored;
  if (typeof key !== "string" || key.length < 1 || key.length > MAX_KEY_LENGTH || typeof ignored !== "boolean") {
    return fail("Invalid request", 400);
  }
  try {
    const current = readIgnored(await getSettings());
    const rest = current.filter((item) => item !== key);
    const list = (ignored ? [...rest, key] : rest).slice(-MAX_IGNORED);
    await updateSettings({ ignoredModelUpgrades: list });
    return NextResponse.json({ success: true, data: { ignored: list }, message: "" });
  } catch (error) {
    console.error("Error saving ignored model upgrades:", error);
    return fail("Could not save model updates", 500);
  }
}
