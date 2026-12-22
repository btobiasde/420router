import { createTask } from "@/lib/probes/service.js";
import { probeRoute, readBody } from "@/lib/probes/http.js";

export const dynamic = "force-dynamic";

export async function POST(request) {
  return probeRoute("probes/tasks", "Failed to create the probe task", async () => (
    { data: { task: await createTask(await readBody(request)) }, message: "Probe task created", status: 201 }
  ));
}
