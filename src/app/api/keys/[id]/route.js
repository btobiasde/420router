import { NextResponse } from "next/server";
import { deleteApiKey, getApiKeyById, updateApiKey } from "@/lib/localDb";
import { validateKeyAccessInput } from "@/shared/utils/keyAccess.js";
import { loadOwnedKey, readSession } from "@/lib/auth/currentUser";
import { parseName } from "@/lib/access/validate.js";
import { accessError } from "@/lib/access/http.js";
import { parseRequestLimit } from "@/lib/access/requestLimit.js";

export const dynamic = "force-dynamic";

const KEY_PROMPT_MAX_CHARS = 8000;

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const session = await readSession();
    if (session?.role === "operator") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (session?.role === "user") {
      const loaded = await loadOwnedKey(id);
      if (loaded.status) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
      return NextResponse.json({
        key: {
          id: loaded.key.id,
          name: loaded.key.name,
          isActive: loaded.key.isActive,
          createdAt: loaded.key.createdAt,
          key: loaded.key.key,
          masked: false,
        },
      });
    }
    const key = await getApiKeyById(id);
    if (!key) return NextResponse.json({ error: "Key not found" }, { status: 404 });
    return NextResponse.json({ key });
  } catch (error) {
    console.log("Error fetching key:", error);
    return NextResponse.json({ error: "Failed to fetch key" }, { status: 500 });
  }
}

export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json();
    const session = await readSession();
    if (session?.role === "operator") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (session?.role === "user") {
      const loaded = await loadOwnedKey(id);
      if (loaded.status) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
      const updateData = {};
      if (body?.name !== undefined) updateData.name = parseName(body.name);
      if (body?.isActive !== undefined) updateData.isActive = !!body.isActive;
      if (updateData.isActive === true && !loaded.key.isActive) {
        return NextResponse.json({ error: "Revoked keys cannot be re-activated" }, { status: 403 });
      }
      const updated = await updateApiKey(id, updateData);
      return NextResponse.json({
        key: {
          id: updated.id,
          name: updated.name,
          isActive: updated.isActive,
          createdAt: updated.createdAt,
          key: `${String(updated.key || "").slice(0, 7)}...${String(updated.key || "").slice(-4)}`,
          masked: true,
        },
      });
    }

    const { isActive, forceModel, forceThinking, forceRules, access, customPrompt, requestLimit } = body;
    const existing = await getApiKeyById(id);
    if (!existing) return NextResponse.json({ error: "Key not found" }, { status: 404 });

    const updateData = {};
    if (isActive !== undefined) updateData.isActive = isActive;
    if (forceModel !== undefined) updateData.forceModel = String(forceModel || "").trim();
    if (forceThinking !== undefined) {
      const thinking = String(forceThinking || "").trim();
      updateData.forceThinking = thinking.toLowerCase() === "auto" ? "" : thinking;
    }
    if (forceRules !== undefined) {
      const list = Array.isArray(forceRules) ? forceRules : [];
      updateData.forceRules = list
        .map((row) => ({
          model: String(row?.model || "").trim() || "*",
          effort: String(row?.effort || "").trim(),
        }))
        .filter((row) => row.effort);
    }
    if (access !== undefined) {
      const checked = validateKeyAccessInput(access);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      updateData.access = checked.value;
    }
    if (customPrompt !== undefined) {
      if (customPrompt !== null && typeof customPrompt !== "string") {
        return NextResponse.json({ error: "customPrompt must be text" }, { status: 400 });
      }
      const text = String(customPrompt || "").replace(/\r\n/g, "\n").trim();
      if (text.length > KEY_PROMPT_MAX_CHARS) {
        return NextResponse.json({ error: `customPrompt is limited to ${KEY_PROMPT_MAX_CHARS} characters` }, { status: 400 });
      }
      updateData.customPrompt = text;
    }
    if (requestLimit !== undefined) {
      try {
        updateData.requestLimit = parseRequestLimit(requestLimit);
      } catch (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
    }

    const updated = await updateApiKey(id, updateData);
    return NextResponse.json({ key: updated });
  } catch (error) {
    if (error instanceof Error && /required|characters/i.test(error.message)) return accessError(error);
    console.log("Error updating key:", error);
    return NextResponse.json({ error: "Failed to update key" }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  try {
    const { id } = await params;
    const session = await readSession();
    if (session?.role === "operator") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (session?.role === "user") {
      const loaded = await loadOwnedKey(id);
      if (loaded.status) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
      await updateApiKey(id, { isActive: false });
      return NextResponse.json({ message: "Key revoked" });
    }

    const deleted = await deleteApiKey(id);
    if (!deleted) return NextResponse.json({ error: "Key not found" }, { status: 404 });
    return NextResponse.json({ message: "Key deleted successfully" });
  } catch (error) {
    console.log("Error deleting key:", error);
    return NextResponse.json({ error: "Failed to delete key" }, { status: 500 });
  }
}
