import { getProbes } from "@/lib/probes/index.js";
import { getProbeRunnerState, summarizeHost } from "@/lib/probes/runner.js";
import { probeRoute } from "@/lib/probes/http.js";

export const dynamic = "force-dynamic";

const MAX_ID_LENGTH = 200;

// GET /api/probes?taskId=&connectionId=
export async function GET(request) {
  return probeRoute("probes", "Failed to load probes", async () => {
    const { searchParams } = new URL(request.url);
    const id = (name) => {
      const value = searchParams.get(name)?.trim();
      return value && value.length <= MAX_ID_LENGTH ? value : null;
    };
    const data = await getProbes({ taskId: id("taskId"), connectionId: id("connectionId") });
    return { data: { ...data, runner: getProbeRunnerState(), host: summarizeHost() } };
  });
}
