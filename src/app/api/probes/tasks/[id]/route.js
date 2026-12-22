import { deleteTask, updateTask } from "@/lib/probes/service.js";
import { probeRoute, readBody } from "@/lib/probes/http.js";

export const dynamic = "force-dynamic";

export async function PUT(request, { params }) {
  return probeRoute("probes/tasks", "Failed to update the probe task", async () => {
    const { id } = await params;
    return { data: { task: await updateTask(id, await readBody(request)) }, message: "Probe task saved" };
  });
}

export async function DELETE(request, { params }) {
  return probeRoute("probes/tasks", "Failed to delete the probe task", async () => {
    const { id } = await params;
    await deleteTask(id);
    return { message: "Probe task deleted" };
  });
}
