export const STATUS_FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "none", label: "No connection" },
];

// noAuth providers (e.g. free proxies) are always usable even though they
// never have a stored connection record, so they never fall into "none".
export function getConnectionStatus(stats, isNoAuth = false) {
  if (isNoAuth) return "active";
  if (!stats || stats.total === 0) return "none";
  return stats.allDisabled ? "inactive" : "active";
}

export function matchesStatusFilter(statusFilter, stats, isNoAuth = false) {
  if (statusFilter === "all") return true;
  return getConnectionStatus(stats, isNoAuth) === statusFilter;
}

export function parseMaxAgents(raw) {
  if (raw === null || raw === undefined) return { valid: true, value: null };
  const text = String(raw).trim();
  if (text === "") return { valid: true, value: null };
  if (!/^\d+$/.test(text)) return { valid: false, value: null };
  const value = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(value) || value < 1) return { valid: false, value: null };
  return { valid: true, value };
}

const STALE_ERROR_MS = 5 * 60 * 1000;

export function isOldError(lastErrorAt) {
  if (!lastErrorAt) return true;
  const time = new Date(lastErrorAt).getTime();
  return !Number.isFinite(time) || Date.now() - time > STALE_ERROR_MS;
}
