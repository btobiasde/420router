import { cookies } from "next/headers";
import { getDashboardAuthSession } from "@/lib/auth/dashboardSession";
import { getApiKeyById } from "@/lib/localDb";
import { getUserById } from "@/lib/db/repos/usersRepo.js";

export async function readSession() {
  const cookieStore = await cookies();
  const session = await getDashboardAuthSession(cookieStore.get("auth_token")?.value);
  if (!session) return null;
  if (!session.userId) {
    if (session.role === "user") return null;
    return { ...session, role: "admin" };
  }
  const user = await getUserById(session.userId);
  if (!user || !user.isActive) return null;
  if (user.role !== "admin" && user.loginEnabled === false) return null;
  if ((Number(session.sv) || 0) !== (Number(user.sessionVersion) || 0)) return null;
  const role = user.role === "admin" || user.role === "user"
    ? user.role
    : (session.role === "admin" ? "admin" : "user");
  return { ...session, role, username: user.username || session.username };
}

export function isAdminSession(session) {
  return !!session && session.role !== "user";
}

export async function requireAdmin() {
  const session = await readSession();
  if (!isAdminSession(session)) return null;
  return session;
}

export async function loadOwnedKey(id) {
  const session = await readSession();
  if (!session) return { status: 401, error: "Unauthorized" };
  const key = await getApiKeyById(id);
  if (!key) return { status: 404, error: "Key not found" };
  if (session.role === "user" && key.ownerUserId !== session.userId) {
    return { status: 404, error: "Key not found" };
  }
  return { session, key };
}
