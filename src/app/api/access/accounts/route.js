import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { accessError, accessFail } from "@/lib/access/http.js";
import { createAccount, listAccountsData } from "@/lib/access/accounts.js";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const data = await listAccountsData();
    return NextResponse.json({ success: true, data, message: "Accounts loaded" });
  } catch (error) {
    return accessError(error);
  }
}

export async function POST(request) {
  if (!(await requireAdmin())) return accessFail("Unauthorized", 401);
  try {
    const body = await request.json().catch(() => ({}));
    const data = await createAccount(body);
    return NextResponse.json({ success: true, data, message: "Account created" }, { status: 201 });
  } catch (error) {
    return accessError(error);
  }
}
