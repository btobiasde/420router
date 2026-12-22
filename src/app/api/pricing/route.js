import { NextResponse } from "next/server";
import { getPricing, updatePricing, resetPricing, resetAllPricing } from "@/lib/localDb.js";
import { getPricingForModel, getUserPricing } from "@/lib/db/repos/pricingRepo.js";
import { getAdapter } from "@/lib/db/driver.js";
import { usageSource } from "@/lib/db/repos/usageRollup.js";
import { loadDisplayNames } from "@/lib/overview/names.js";
import { getDefaultPricing } from "open-sse/providers/pricing.js";
import { validatePeak } from "open-sse/providers/peakPricing.js";

const IN_USE_MS = 30 * 24 * 60 * 60 * 1000;

// Models that had traffic lately, with the rates the cost calculation applies.
async function modelsInUse() {
  const [db, names] = await Promise.all([getAdapter(), loadDisplayNames()]);
  const source = usageSource(db, new Date(Date.now() - IN_USE_MS).toISOString());
  const rows = db.all(
    `SELECT provider, model, SUM(requests) AS requests FROM ${source.sql} WHERE model != '' GROUP BY provider, model ORDER BY requests DESC`,
    source.params
  );
  return Promise.all(rows.map(async (r) => ({
    provider: r.provider, providerName: names.provider(r.provider), model: r.model, requests: r.requests,
    rates: await getPricingForModel(r.provider, r.model),
  })));
}

/**
 * GET /api/pricing
 * Get current pricing configuration (merged user + defaults)
 * With ?overrides=1 the stored overrides and the models in use are returned next to the merged map.
 */
export async function GET(request) {
  try {
    const pricing = await getPricing();
    const searchParams = request?.url ? new URL(request.url).searchParams : null;
    if (searchParams?.get("overrides") === "1") {
      const [overrides, inUse] = await Promise.all([getUserPricing(), modelsInUse()]);
      return NextResponse.json({ pricing, overrides, inUse });
    }
    return NextResponse.json(pricing);
  } catch (error) {
    console.error("Error fetching pricing:", error);
    return NextResponse.json(
      { error: "Failed to fetch pricing" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/pricing
 * Update pricing configuration
 * Body: { provider: { model: { input: number, output: number, cached: number, ..., peak?: object | null } } }
 */
export async function PATCH(request) {
  try {
    const body = await request.json();

    // Validate body structure
    if (typeof body !== "object" || body === null) {
      return NextResponse.json(
        { error: "Invalid pricing data format" },
        { status: 400 }
      );
    }

    // Validate pricing structure
    for (const [provider, models] of Object.entries(body)) {
      if (typeof models !== "object" || models === null) {
        return NextResponse.json(
          { error: `Invalid pricing for provider: ${provider}` },
          { status: 400 }
        );
      }

      for (const [model, pricing] of Object.entries(models)) {
        if (typeof pricing !== "object" || pricing === null) {
          return NextResponse.json(
            { error: `Invalid pricing for model: ${provider}/${model}` },
            { status: 400 }
          );
        }

        // Validate pricing fields
        const validFields = ["input", "output", "cached", "reasoning", "cache_creation"];
        for (const [key, value] of Object.entries(pricing)) {
          if (key === "peak") {
            if (value === null) {
              delete pricing.peak;
              continue;
            }
            const checked = validatePeak(value);
            if (!checked.ok) {
              return NextResponse.json(
                { error: `${checked.message} (${provider}/${model})` },
                { status: 400 }
              );
            }
            pricing.peak = checked.value;
            continue;
          }
          if (!validFields.includes(key)) {
            return NextResponse.json(
              { error: `Invalid pricing field: ${key} for ${provider}/${model}` },
              { status: 400 }
            );
          }
          if (typeof value !== "number" || isNaN(value) || value < 0) {
            return NextResponse.json(
              { error: `Invalid pricing value for ${key} in ${provider}/${model}: must be non-negative number` },
              { status: 400 }
            );
          }
        }
      }
    }

    const updatedPricing = await updatePricing(body);
    return NextResponse.json(updatedPricing);
  } catch (error) {
    console.error("Error updating pricing:", error);
    return NextResponse.json(
      { error: "Failed to update pricing" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/pricing
 * Reset pricing to defaults
 * Query params: ?provider=xxx&model=yyy (optional)
 */
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const provider = searchParams.get("provider");
    const model = searchParams.get("model");

    if (provider && model) {
      // Reset specific model
      await resetPricing(provider, model);
    } else if (provider) {
      // Reset entire provider
      await resetPricing(provider);
    } else {
      // Reset all pricing
      await resetAllPricing();
    }

    const pricing = await getPricing();
    return NextResponse.json(pricing);
  } catch (error) {
    console.error("Error resetting pricing:", error);
    return NextResponse.json(
      { error: "Failed to reset pricing" },
      { status: 500 }
    );
  }
}

/**
 * GET /api/pricing/defaults
 * Get default pricing configuration
 */
export async function GET_DEFAULTS() {
  try {
    const defaultPricing = getDefaultPricing();
    return NextResponse.json(defaultPricing);
  } catch (error) {
    console.error("Error fetching default pricing:", error);
    return NextResponse.json(
      { error: "Failed to fetch default pricing" },
      { status: 500 }
    );
  }
}