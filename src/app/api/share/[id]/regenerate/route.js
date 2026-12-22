import { resolveActiveShare, shareFail, shareOk } from "@/lib/share/http.js";
import { regenerateShareKey } from "@/lib/share/service.js";

export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  try {
    const { id } = await params;
    const resolved = await resolveActiveShare(id, request, { regenerate: true });
    if (resolved.response) return resolved.response;
    const data = await regenerateShareKey(resolved.apiKey);
    if (!data) return shareFail();
    return shareOk(data, "Key regenerated");
  } catch (error) {
    console.log(`[share] regenerate failed: ${error?.message || error}`);
    return shareFail("Request failed", 500);
  }
}
