import { NextResponse } from "next/server";
import { getApiKeys, createApiKey } from "@/lib/localDb";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { readSession } from "@/lib/auth/currentUser";
import { countKeysForUser, keyUsageMap } from "@/lib/db/repos/usersRepo.js";
import { windowStartIso, roundUsd } from "@/lib/access/limits.js";
import { parseName } from "@/lib/access/validate.js";
import { accessError } from "@/lib/access/http.js";

export const dynamic = "force-dynamic";

const MAX_ACTIVE_KEYS = 20;
const MAX_OWNED_KEYS = 50;

function maskSecret(secret) {
  const value = String(secret || "");
  if (value.length < 12) return "********";
  return `${value.slice(0, 7)}...${value.slice(-4)}`;
}

function userKey(row) {
  return {
    id: row.id,
    name: row.name,
    isActive: row.isActive,
    createdAt: row.createdAt,
    key: maskSecret(row.key),
    masked: true,
  };
}

// Additive usage fields per key, same source as Access (usageHistory, list-price
// USD, current UTC month). One grouped query for all keys, not one per key.
// The aggregate scans ~0.7 s on a large usageHistory and /api/keys is fetched by
// many pages, so the result is cached briefly per key set and month window.
// Usage is best-effort: a failing lookup must not break the key list.
const USAGE_CACHE_TTL_MS = 30 * 1000;
const usageCache = (globalThis.__keysUsageCache ??= new Map());

async function cachedKeyUsage(secrets, sinceIso) {
  const cacheKey = `${sinceIso}|${[...secrets].sort().join(",")}`;
  const hit = usageCache.get(cacheKey);
  if (hit && Date.now() - hit.at < USAGE_CACHE_TTL_MS) return hit.value;
  const value = await keyUsageMap(secrets, sinceIso);
  if (usageCache.size > 50) usageCache.clear();
  usageCache.set(cacheKey, { at: Date.now(), value });
  return value;
}

async function withUsage(rows) {
  let usage = {};
  try {
    usage = await cachedKeyUsage(rows.map((row) => row.key).filter(Boolean), windowStartIso("month"));
  } catch (error) {
    console.log(`[keys] usage lookup failed: ${error?.message || error}`);
  }
  return (serialized, row) => ({
    ...serialized,
    lastUsed: usage[row.key]?.lastUsed || null,
    monthSpend: roundUsd(usage[row.key]?.cost || 0),
  });
}

export async function GET() {
  try {
    const session = await readSession();
    if (session?.role === "operator") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (session?.role === "user") {
      const { getApiKeysByOwner } = await import("@/lib/db/repos/apiKeysRepo.js");
      const keys = await getApiKeysByOwner(session.userId);
      const addUsage = await withUsage(keys);
      return NextResponse.json({ keys: keys.map((row) => addUsage(userKey(row), row)) });
    }
    const keys = (await getApiKeys()).filter((item) => !item.ownerUserId);
    const addUsage = await withUsage(keys);
    return NextResponse.json({ keys: keys.map((row) => addUsage(row, row)) });
  } catch (error) {
    console.log("Error fetching keys:", error);
    return NextResponse.json({ error: "Failed to fetch keys" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const session = await readSession();
    if (session?.role === "operator") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const body = await request.json();
    const machineId = await getConsistentMachineId();

    if (session?.role === "user") {
      const name = parseName(body?.name);
      const counts = await countKeysForUser(session.userId);
      if (counts.active >= MAX_ACTIVE_KEYS || counts.total >= MAX_OWNED_KEYS) {
        return NextResponse.json({ error: "Key limit reached" }, { status: 400 });
      }
      const apiKey = await createApiKey(name, machineId, session.userId);
      return NextResponse.json({
        id: apiKey.id,
        name: apiKey.name,
        key: apiKey.key,
        isActive: true,
        createdAt: apiKey.createdAt,
      }, { status: 201 });
    }

    const { name } = body;
    if (!name) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    const apiKey = await createApiKey(name, machineId);
    return NextResponse.json({
      key: apiKey.key,
      name: apiKey.name,
      id: apiKey.id,
      machineId: apiKey.machineId,
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /required|characters/i.test(error.message)) return accessError(error);
    console.log("Error creating key:", error);
    return NextResponse.json({ error: "Failed to create key" }, { status: 500 });
  }
}
