import { getProbeRunnerState, summarizeHost } from "@/lib/probes/runner.js";
import { runEnabledTasks, runTaskNow } from "@/lib/probes/service.js";
import { probeRoute } from "@/lib/probes/http.js";

export const dynamic = "force-dynamic";

// POST /api/probes/run  { taskId? }
// Runs one task (also a paused one) or all enabled tasks and waits for them.
export async function POST(request) {
  return probeRoute("probes/run", "Probe run failed", async () => {
    let body = null;
    try { body = await request.json(); } catch { body = null; }
    const taskId = typeof body?.taskId === "string" && body.taskId.trim() ? body.taskId.trim() : null;
    const rows = taskId ? await runTaskNow(taskId) : await runEnabledTasks();
    return { data: { rows, state: getProbeRunnerState() }, message: `${rows.length} probe(s) run` };
  });
}

export async function GET() {
  return probeRoute("probes/run", "Failed to load the runner state", async () => (
    { data: { state: getProbeRunnerState(), host: summarizeHost() } }
  ));
}
