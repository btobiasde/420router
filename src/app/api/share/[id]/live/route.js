import { resolveActiveShare, shareFail, shareOk } from "@/lib/share/http.js";
import { getShareLive } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const resolved = await resolveActiveShare(id, request);
    if (resolved.response) return resolved.response;
    const data = await getShareLive(resolved.apiKey);
    return shareOk(data, "Live loaded");
  } catch (error) {
    console.log(`[share] live failed: ${error?.message || error}`);
    return shareFail("Request failed", 500);
  }
}
