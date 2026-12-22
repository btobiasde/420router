import { resolveActiveShare, shareFail, shareOk } from "@/lib/share/http.js";
import { getShareUsage } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const resolved = await resolveActiveShare(id, request);
    if (resolved.response) return resolved.response;
    const period = new URL(request.url).searchParams.get("period") || "today";
    const data = await getShareUsage(resolved.apiKey, period);
    return shareOk(data, "Usage loaded");
  } catch (error) {
    console.log(`[share] usage failed: ${error?.message || error}`);
    return shareFail("Request failed", 500);
  }
}
