import { resolveActiveShare, shareFail, shareOk } from "@/lib/share/http.js";
import { getShareModels } from "@/lib/share/models.js";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const resolved = await resolveActiveShare(id, request);
    if (resolved.response) return resolved.response;
    const data = await getShareModels(resolved.apiKey);
    return shareOk(data, "Models loaded");
  } catch (error) {
    console.log(`[share] models failed: ${error?.message || error}`);
    return shareFail("Request failed", 500);
  }
}
