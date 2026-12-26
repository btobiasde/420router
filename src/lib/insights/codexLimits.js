// Codex plan windows for the Live page, in the shape the Claude limits use.
// The numbers come from the reset watcher (codexDiscordAlerts.js), which reads
// every account in the background: showing them costs no extra provider call.

const WARNING_PERCENT = 75;
const HIGH_PERCENT = 90;

function severityOf(percent) {
  if (percent >= HIGH_PERCENT) return "high";
  return percent >= WARNING_PERCENT ? "warning" : null;
}

/** One watcher reading -> [{ kind, percent, severity, resetsAt }], highest use first. */
export function codexLimits(reading, nowMs = Date.now()) {
  return ["session", "weekly"]
    .map((name) => reading?.[name])
    .filter((window) => Number.isFinite(window?.used))
    .map((window) => {
      const resetMs = Date.parse(window.resetAt || "");
      // The window has reset since the last reading.
      const over = Number.isFinite(resetMs) && resetMs <= nowMs;
      const percent = over ? 0 : window.used;
      return {
        // Some plans report their only, week-long window as "session".
        kind: window.long ? "weekly_all" : "session",
        percent,
        severity: severityOf(percent),
        resetsAt: over || !Number.isFinite(resetMs) ? null : new Date(resetMs).toISOString(),
      };
    })
    .sort((a, b) => b.percent - a.percent);
}
