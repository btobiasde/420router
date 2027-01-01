export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initConsoleLogCapture } = await import("@/lib/consoleLogBuffer");
    initConsoleLogCapture();

    // Server-only: lets capabilities.js read the synced catalog without pulling
    // node:fs into the dashboard's browser bundle.
    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    await installCatalogSource();

    const { startModelCatalogSync } = await import("@/lib/modelCatalog/sync.js");
    startModelCatalogSync();

    // Hourly look at which models are free, for the Free models page and its alerts.
    const { startFreeModelWatch } = await import("@/lib/modelCatalog/freeModels.js");
    startFreeModelWatch();

    // Load the session history before the server takes traffic: parsing it on
    // the first LLM request would hold that request up.
    const { ensureSessionStore } = await import("@/lib/db/repos/sessionsRepo.js");
    await ensureSessionStore();

    // Screenshots and thread ids of running conversations, from the container this one replaces.
    const { pullMemory } = await import("@/lib/handover/pull.js");
    await pullMemory();

    const { getAdapter } = await import("@/lib/db/driver.js");
    const { startUsageRollupSync } = await import("@/lib/db/repos/usageRollup.js");
    startUsageRollupSync(getAdapter);

    // Fixes the moment from which failed attempts are on record, so the
    // dashboard never shows an error rate for a time nobody measured.
    const { recordingSince } = await import("@/lib/db/repos/requestErrorsRepo.js");
    recordingSince(await getAdapter());

    // Speed probes: runs the probe tasks managed in the panel.
    const { startProbeRunner } = await import("@/lib/probes/runner.js");
    startProbeRunner();

    // Weekly usage of accounts that keep a share of their limit for the owner.
    const { startReserveUsagePolling } = await import("@/lib/accountSchedule/poller.js");
    startReserveUsagePolling();

    // Reset alerts, usage reads and tunnels. The root layout imports this too,
    // but only once somebody opens the dashboard.
    await import("@/shared/services/bootstrap.js");
  }
}
