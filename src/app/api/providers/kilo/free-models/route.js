import { NextResponse } from "next/server";
import { fetchKiloGatewayModels, pickKiloCatalog } from "open-sse/utils/kiloModels.js";

let cachedModels = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 60 * 60 * 1000;

export async function GET() {
  const now = Date.now();
  if (cachedModels && now - cacheTimestamp < CACHE_TTL_MS) {
    return NextResponse.json({ models: cachedModels, cached: true });
  }

  try {
    const all = await fetchKiloGatewayModels();
    const models = pickKiloCatalog(all);
    cachedModels = models;
    cacheTimestamp = now;
    return NextResponse.json({ models, cached: false });
  } catch (error) {
    if (cachedModels) {
      return NextResponse.json({ models: cachedModels, cached: true, warning: error.message });
    }
    return NextResponse.json(
      { models: [], error: `Failed to fetch Kilo models: ${error.message}` },
      { status: 502 }
    );
  }
}
