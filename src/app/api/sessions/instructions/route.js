import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireAdmin } from "@/lib/auth/currentUser";
import { ensureSessionStore } from "@/lib/db/repos/sessionsRepo.js";
import {
  queueInstruction, cancelInstruction, getSession, normalizeInstructionText, BROADCAST_TARGET, SESSION_LIMITS,
} from "open-sse/services/liveSessions.js";

export const dynamic = "force-dynamic";

const MAX_EXPIRY_MINUTES = 24 * 60;

const fail = (status, message) => NextResponse.json({ success: false, data: null, message }, { status });

// POST /api/sessions/instructions { target: "<sessionId>" | "*", text, expiresInMinutes? }
export async function POST(request) {
  const admin = await requireAdmin();
  if (!admin) return fail(403, "Forbidden");
  let body;
  try { body = await request.json(); } catch { return fail(400, "Invalid JSON body"); }

  const target = typeof body?.target === "string" ? body.target.trim() : "";
  if (!target) return fail(400, "Choose a session or all sessions");
  if (typeof body?.text !== "string" || !normalizeInstructionText(body.text)) return fail(400, "Message must not be empty");
  if (body.text.trim().length > SESSION_LIMITS.INSTRUCTION_MAX_CHARS) {
    return fail(400, `Message is limited to ${SESSION_LIMITS.INSTRUCTION_MAX_CHARS} characters`);
  }
  let expiresAt = null;
  if (body.expiresInMinutes != null) {
    const minutes = Number(body.expiresInMinutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_EXPIRY_MINUTES) {
      return fail(400, `Expiry must be between 1 and ${MAX_EXPIRY_MINUTES} minutes`);
    }
    expiresAt = Date.now() + minutes * 60 * 1000;
  }

  try {
    await ensureSessionStore();
    if (target !== BROADCAST_TARGET && !getSession(target)) return fail(404, "Session not found");
    const ins = queueInstruction({
      id: randomUUID(),
      target,
      text: body.text,
      createdBy: admin.userId || admin.username || "admin",
      expiresAt,
    });
    if (!ins) return fail(400, "Message could not be queued");
    return NextResponse.json({ success: true, data: ins, message: "Queued" });
  } catch (error) {
    console.error("[sessions] queue instruction failed:", error);
    return fail(500, "Failed to queue message");
  }
}

// DELETE /api/sessions/instructions?id=...
export async function DELETE(request) {
  if (!(await requireAdmin())) return fail(403, "Forbidden");
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return fail(400, "Missing id");
  try {
    await ensureSessionStore();
    if (!cancelInstruction(id)) return fail(404, "Message not found or already cancelled");
    return NextResponse.json({ success: true, data: { id }, message: "Cancelled" });
  } catch (error) {
    console.error("[sessions] cancel instruction failed:", error);
    return fail(500, "Failed to cancel message");
  }
}
