import { resolveActiveShare, shareFail, shareOk } from "@/lib/share/http.js";
import { getShareSummary } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const resolved = await resolveActiveShare(id, request);
    if (resolved.response) return resolved.response;
    const data = await getShareSummary(resolved.apiKey);
    return shareOk(data, "Summary loaded");
  } catch (error) {
    console.log(`[share] summary failed: ${error?.message || error}`);
    return shareFail("Request failed", 500);
  }
}
