import {
  listUsers,
  getUserById,
  getUserByUsername,
  getUserByDiscordId,
  setUserDiscordId,
  createUser,
  updateManagedUser as updateManagedUserRow,
  deleteAccountUser,
  bumpUserSessionVersion,
  keyCountsByOwner,
  monthSpendByOwner,
} from "../db/repos/usersRepo.js";
import { listPlans, getPlanById } from "../db/repos/plansRepo.js";
import { normalizeLimits, roundUsd, windowStartIso } from "./limits.js";
import { parseLimits, parseUsername, parsePassword } from "./validate.js";
import { writeAudit } from "./audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DISCORD_ID = /^\d{15,21}$/;
const ROLES = ["user", "operator", "admin"];
const SELF_MESSAGE = "You cannot lock, demote or delete your own account";
const LAST_ADMIN_MESSAGE = "At least one active admin must remain";

function parseDisplayName(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error("Display name must be text");
  const text = value.trim();
  if (!text) return null;
  if (text.length > 64) throw new Error("Display name must be at most 64 characters");
  return text;
}

function parseDiscordId(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error("Discord ID must be 15-21 digits");
  }
  const text = String(value).trim();
  if (!text) return null;
  if (!DISCORD_ID.test(text)) throw new Error("Discord ID must be 15-21 digits");
  return text;
}

function parseRole(value) {
  if (!ROLES.includes(value)) throw new Error("Invalid role");
  return value;
}

function isActiveAdmin(user) {
  return !!user && user.role === "admin" && user.isActive === true;
}

function isSelf(target, actor) {
  return !!(actor?.userId && target?.id && actor.userId === target.id);
}

async function otherActiveAdminCount(excludeId) {
  const users = await listUsers();
  return users.filter((user) => user.role === "admin" && user.isActive && user.id !== excludeId).length;
}

async function resolveTemplate(templateId) {
  if (templateId === null || templateId === undefined || templateId === "") {
    return { planId: null, limits: null };
  }
  if (typeof templateId !== "string" || !UUID.test(templateId)) throw new Error("Invalid template");
  const template = await getPlanById(templateId);
  if (!template) throw new Error("Invalid template");
  return { planId: template.id, limits: parseLimits(template.limits ?? null) };
}

function serializeManagedUser(user, extras = {}) {
  const isAdmin = user.role === "admin";
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || null,
    role: user.role,
    isActive: user.isActive,
    loginEnabled: isAdmin ? true : user.loginEnabled,
    planId: isAdmin ? null : (user.planId || null),
    planName: isAdmin ? null : (extras.planName || null),
    limits: isAdmin ? null : normalizeLimits(user.limits),
    keyCount: extras.keyCount || 0,
    monthSpend: roundUsd(extras.monthSpend || 0),
    lastLoginAt: user.lastLoginAt || null,
    discordId: user.discordId || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function listUsersAdmin() {
  const [users, plans, keyCounts, spend] = await Promise.all([
    listUsers(),
    listPlans(),
    keyCountsByOwner(),
    monthSpendByOwner(windowStartIso("month")),
  ]);
  const planNames = new Map(plans.map((plan) => [plan.id, plan.name]));
  return users.map((user) =>
    serializeManagedUser(user, {
      planName: planNames.get(user.planId) || null,
      keyCount: keyCounts[user.id] || 0,
      monthSpend: spend[user.id] || 0,
    })
  );
}

async function getSerializedUser(id) {
  const users = await listUsersAdmin();
  return users.find((user) => user.id === id) || null;
}

export async function createManagedUser(body = {}, actor = null) {
  const username = parseUsername(body.username);
  const displayName = parseDisplayName(body.displayName ?? body.name);
  const role = parseRole(body.role === undefined || body.role === null || body.role === "" ? "user" : body.role);
  if (await getUserByUsername(username)) return { status: 409, error: "Username already exists" };
  const hasPassword = body.password !== undefined && body.password !== null && body.password !== "";
  if (role !== "user" && !hasPassword) throw new Error(`Password is required for ${role} users`);
  const password = hasPassword ? parsePassword(body.password) : null;
  let planId = null;
  let limits = null;
  if (role === "user") {
    const rawPlan = body.planId !== undefined ? body.planId : body.templateId;
    const resolved = await resolveTemplate(rawPlan);
    planId = resolved.planId;
    limits = resolved.limits;
  }
  const created = await createUser({
    username,
    displayName,
    password,
    loginEnabled: role === "admin" ? true : !!password,
    role,
    planId,
    limits,
  });
  await writeAudit({ actor, target: created, action: "user_created", detail: role });
  return { user: await getSerializedUser(created.id) };
}

export async function updateManagedUser(id, body = {}, actor = null) {
  const existing = await getUserById(id);
  if (!existing) return { status: 404, error: "User not found" };
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const patch = {};
  const audits = [];
  let bumpSession = false;
  let password = undefined;

  const nextRole = has("role") ? parseRole(body.role) : existing.role;
  const nextActive = has("isActive") ? !!body.isActive : existing.isActive;
  const roleChanged = nextRole !== existing.role;
  const activeChanged = nextActive !== existing.isActive;

  if (isSelf(existing, actor)) {
    if (roleChanged && nextRole !== "admin") return { status: 409, error: SELF_MESSAGE };
    if (activeChanged && !nextActive) return { status: 409, error: SELF_MESSAGE };
  }
  if (isActiveAdmin(existing) && ((roleChanged && nextRole !== "admin") || (activeChanged && !nextActive))) {
    if ((await otherActiveAdminCount(existing.id)) === 0) {
      return { status: 409, error: LAST_ADMIN_MESSAGE };
    }
  }

  if (has("username")) {
    const username = parseUsername(body.username);
    if (username !== existing.username) {
      const taken = await getUserByUsername(username);
      if (taken && taken.id !== existing.id) return { status: 409, error: "Username already exists" };
      patch.username = username;
      audits.push({ action: "username_changed", detail: `${existing.username}->${username}` });
    }
  }
  if (has("displayName") || has("name")) {
    patch.displayName = parseDisplayName(has("displayName") ? body.displayName : body.name);
  }
  if (roleChanged) {
    patch.role = nextRole;
    bumpSession = true;
    audits.push({ action: "role_changed", detail: `${existing.role}->${nextRole}` });
  }

  if (nextRole === "admin") {
    patch.planId = null;
    patch.limits = null;
  } else {
    const rawPlan = has("planId") ? body.planId : (has("templateId") ? body.templateId : undefined);
    if (rawPlan !== undefined) {
      const resolved = await resolveTemplate(rawPlan);
      patch.planId = resolved.planId;
      if (!has("limits") && resolved.planId) patch.limits = resolved.limits;
    }
    if (has("limits")) patch.limits = parseLimits(body.limits);
  }

  const hasPassword = has("password") && body.password !== undefined && body.password !== null && body.password !== "";
  if (hasPassword) {
    password = parsePassword(body.password);
    bumpSession = true;
    audits.push({ action: "password_reset", detail: null });
  }

  if (nextRole !== "admin" && has("loginEnabled")) {
    const nextLogin = !!body.loginEnabled;
    patch.loginEnabled = nextLogin;
    if (nextLogin !== existing.loginEnabled) {
      if (nextLogin) {
        audits.push({ action: "login_enabled", detail: null });
      } else {
        bumpSession = true;
        audits.push({ action: "login_disabled", detail: null });
      }
    }
  }

  if (has("isActive")) {
    patch.isActive = nextActive;
    if (activeChanged) {
      if (nextActive) {
        audits.push({ action: "unlocked", detail: null });
      } else {
        bumpSession = true;
        audits.push({ action: "locked", detail: null });
      }
    }
  }

  let discordChange = null;
  let discordChanged = false;
  if (has("discordId")) {
    const discordId = parseDiscordId(body.discordId);
    const currentDiscord = existing.discordId || null;
    if (discordId !== currentDiscord) {
      if (discordId) {
        const owner = await getUserByDiscordId(discordId);
        if (owner && owner.id !== existing.id) {
          return { status: 409, error: "Discord ID is already linked to another user" };
        }
      }
      discordChange = discordId;
      discordChanged = true;
    }
  }

  const updated = await updateManagedUserRow(id, patch, password, { bumpSession });
  if (!updated) return { status: 404, error: "User not found" };
  if (updated.error) return { status: 400, error: updated.error };

  if (discordChanged) {
    try {
      await setUserDiscordId(id, discordChange);
    } catch (error) {
      if (/unique constraint/i.test(error?.message || "")) {
        return { status: 409, error: "Discord ID is already linked to another user" };
      }
      throw error;
    }
    audits.push({ action: "discord_changed", detail: discordChange ? `set ${discordChange}` : "cleared" });
  }

  for (const entry of audits) {
    await writeAudit({
      actor,
      target: { id: existing.id, username: updated.username },
      action: entry.action,
      detail: entry.detail,
    });
  }
  return { user: await getSerializedUser(id) };
}

export async function deleteManagedUser(id, actor = null) {
  const existing = await getUserById(id);
  if (!existing) return { status: 404, error: "User not found" };
  if (isSelf(existing, actor)) return { status: 409, error: SELF_MESSAGE };
  if (isActiveAdmin(existing) && (await otherActiveAdminCount(existing.id)) === 0) {
    return { status: 409, error: LAST_ADMIN_MESSAGE };
  }
  await bumpUserSessionVersion(id);
  const ok = await deleteAccountUser(id, { allowAdmin: true });
  if (!ok) return { status: 404, error: "User not found" };
  await writeAudit({ actor, target: existing, action: "user_deleted", detail: existing.role });
  return { id };
}
