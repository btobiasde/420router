import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { createUser, getUserByUsername } from "@/lib/db/repos/usersRepo.js";
import { getPlanById } from "@/lib/db/repos/plansRepo.js";
import { getAccountById, listAccountsData } from "@/lib/access/accounts.js";
import { parsePassword, parseProviderLimits, parseTokenLimit, parseUsername, parseLimits } from "@/lib/access/validate.js";
import { accessError, accessFail } from "@/lib/access/http.js";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET() {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const { accounts } = await listAccountsData();
    return NextResponse.json({ users: accounts });
  } catch (error) {
    return accessError(error);
  }
}

export async function POST(request) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const body = await request.json().catch(() => ({}));
    const username = parseUsername(body?.username);
    if (await getUserByUsername(username)) throw new Error("Username already exists");
    const password = parsePassword(body?.password);
    let planId = null;
    let limits = null;
    if (body?.planId) {
      if (typeof body.planId !== "string" || !UUID.test(body.planId)) throw new Error("Invalid plan");
      const plan = await getPlanById(body.planId);
      if (!plan) throw new Error("Invalid plan");
      planId = plan.id;
      limits = parseLimits(plan.limits ?? null);
    }
    await createUser({
      username,
      displayName: body?.displayName ? String(body.displayName).trim() : null,
      password,
      loginEnabled: true,
      planId,
      limits,
      tokenLimit: parseTokenLimit(body?.tokenLimit, { allowUnlimited: true }),
      providerLimits: body?.providerLimits === undefined
        ? null
        : parseProviderLimits(body.providerLimits, { allowNull: true }),
    });
    const user = await getUserByUsername(username);
    return NextResponse.json({ user: await getAccountById(user.id) }, { status: 201 });
  } catch (error) {
    return accessError(error);
  }
}
