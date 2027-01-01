import { getErrorCode } from "@/shared/utils";
import { statusText } from "@/shared/utils/errorText";

function getConnectionErrorTag(connection) {
  if (!connection) return null;

  const explicitType = connection.lastErrorType;
  if (explicitType === "runtime_error") return "RUNTIME";
  if (
    explicitType === "upstream_auth_error" ||
    explicitType === "auth_missing" ||
    explicitType === "token_refresh_failed" ||
    explicitType === "token_expired"
  )
    return "AUTH";
  if (explicitType === "upstream_rate_limited") return "429";
  if (explicitType === "upstream_unavailable") return "5XX";
  if (explicitType === "network_error") return "NET";

  const numericCode = Number(connection.errorCode);
  if (Number.isFinite(numericCode) && numericCode >= 400)
    return String(numericCode);

  const fromMessage = getErrorCode(connection.lastError);
  if (fromMessage === "401" || fromMessage === "403") return "AUTH";
  if (fromMessage && fromMessage !== "ERR") return fromMessage;

  const msg = (connection.lastError || "").toLowerCase();
  if (
    msg.includes("runtime") ||
    msg.includes("not runnable") ||
    msg.includes("not installed")
  )
    return "RUNTIME";
  if (
    msg.includes("invalid api key") ||
    msg.includes("token invalid") ||
    msg.includes("revoked") ||
    msg.includes("unauthorized")
  )
    return "AUTH";

  return "ERR";
}

const TAG_TEXT = { AUTH: "Sign-in problem", RUNTIME: "Not runnable", NET: "Network error", "5XX": "Provider unavailable", ERR: "Last request failed" };

function effectiveStatus(connection) {
  const locked = Object.entries(connection).some(
    ([key, value]) => key.startsWith("modelLock_") && value && new Date(value).getTime() > Date.now()
  );
  return connection.testStatus === "unavailable" && !locked ? "active" : connection.testStatus;
}

export function summarizeConnections(connections) {
  const enabled = connections.filter((c) => c.isActive !== false);
  const failing = enabled.filter((c) => ["error", "expired", "unavailable"].includes(effectiveStatus(c)));
  const latest = [...failing].sort((x, y) => new Date(y.lastErrorAt || 0) - new Date(x.lastErrorAt || 0))[0];
  const tag = latest ? getConnectionErrorTag(latest) : null;
  return {
    total: connections.length,
    names: (enabled.length ? enabled : connections).map((c) => c.name || c.displayName || c.email || c.id?.slice(0, 8)).filter(Boolean),
    enabled: enabled.length,
    offHours: enabled.filter((c) => c.scheduleState && !c.scheduleState.open).length,
    failing: failing.length,
    errorText: tag ? TAG_TEXT[tag] || statusText(Number(tag)) : null,
    errorAt: latest?.lastErrorAt || null,
    allDisabled: connections.length > 0 && enabled.length === 0,
  };
}
