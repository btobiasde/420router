import { getTaskOptions } from "@/lib/probes/service.js";
import { probeRoute } from "@/lib/probes/http.js";

export const dynamic = "force-dynamic";

export async function GET() {
  return probeRoute("probes/tasks/options", "Failed to load the probe options", async () => (
    { data: await getTaskOptions() }
  ));
}
