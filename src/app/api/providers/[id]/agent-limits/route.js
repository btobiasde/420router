import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { resolveProviderAlias } from "open-sse/services/model.js";
import { getAgentSlotStatus, wakeAgentSlots } from "@/sse/services/agentSlots.js";

export const dynamic = "force-dynamic";

const MIN_LIMIT = 1;
const MAX_LIMIT = 1000;
const MAX_MODELS = 500;
const MAX_MODEL_ID_LENGTH = 200;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const isEmpty = (value) => value === undefined || value === null || value === "";
const isLimit = (value) => Number.isInteger(value) && value >= MIN_LIMIT && value <= MAX_LIMIT;
const RANGE_TEXT = `must be an integer from ${MIN_LIMIT} to ${MAX_LIMIT}`;

/** Returns { limit } (null = delete the provider key) or { error }. */
function normalizeLimits(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Body must be an object" };
  const { max, models } = body;
  if (!isEmpty(max) && !isLimit(max)) return { error: `max ${RANGE_TEXT}` };
  if (!isEmpty(models) && (typeof models !== "object" || Array.isArray(models))) {
    return { error: "models must be an object" };
  }

  const entries = Object.entries(models || {}).filter(([, value]) => !isEmpty(value));
  if (entries.length > MAX_MODELS) return { error: `Too many models (max ${MAX_MODELS})` };
  for (const [modelId, value] of entries) {
    if (!modelId || modelId.length > MAX_MODEL_ID_LENGTH || RESERVED_KEYS.has(modelId)) {
      return { error: "Invalid model id" };
    }
    if (!isLimit(value)) return { error: `Limit of ${modelId} ${RANGE_TEXT}` };
  }

  const limit = { max: isEmpty(max) ? null : max, models: Object.fromEntries(entries) };
  return { limit: limit.max === null && !entries.length ? null : limit };
}

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

function ok(providerId, limit) {
  return NextResponse.json({
    success: true,
    data: { max: limit?.max ?? null, models: limit?.models || {}, ...getAgentSlotStatus(providerId) },
    message: "",
  });
}

async function providerIdOf(params) {
  const { id } = await params;
  const providerId = resolveProviderAlias(id);
  return RESERVED_KEYS.has(providerId) ? null : providerId;
}

export async function GET(request, { params }) {
  try {
    const providerId = await providerIdOf(params);
    if (!providerId) return fail("Invalid provider id", 400);
    const { agentLimits } = await getSettings();
    return ok(providerId, agentLimits?.[providerId]);
  } catch (error) {
    console.log("Error getting agent limits:", error);
    return fail("Failed to get agent limits", 500);
  }
}

export async function PUT(request, { params }) {
  try {
    const providerId = await providerIdOf(params);
    if (!providerId) return fail("Invalid provider id", 400);
    const body = await request.json().catch(() => null);
    const { limit, error } = normalizeLimits(body);
    if (error) return fail(error, 400);
    const { agentLimits } = await getSettings();
    const next = { ...agentLimits };
    if (limit) next[providerId] = limit;
    else delete next[providerId];
    await updateSettings({ agentLimits: next });
    await wakeAgentSlots();
    return ok(providerId, limit);
  } catch (error) {
    console.log("Error saving agent limits:", error);
    return fail("Failed to save agent limits", 500);
  }
}
