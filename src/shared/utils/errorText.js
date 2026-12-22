const STATUS_TEXT = {
  400: "Bad request", 401: "Sign-in expired", 402: "No credit", 403: "Access denied", 404: "Model not found",
  408: "Timeout", 413: "Request too large", 422: "Rejected input", 429: "Rate limited",
  500: "Provider error", 502: "Connection failed", 503: "Provider unavailable", 504: "Timeout", 529: "Provider overloaded",
};
const MAX_CHARS = 160;

export function statusText(status) {
  if (STATUS_TEXT[status]) return STATUS_TEXT[status];
  return status >= 500 ? "Provider error" : "Request failed";
}

export function messageFromJson(text) {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try {
    const parsed = JSON.parse(text.slice(start));
    const message = parsed?.error?.message ?? parsed?.message ?? parsed?.error;
    return typeof message === "string" ? message : null;
  } catch {
    return text.slice(start).match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)/)?.[1] || null;
  }
}

export function readableError(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return "";
  const status = Number(text.match(/^\[?(\d{3})\]?\b/)?.[1]);
  const rest = text.replace(/^\[?\d{3}\]?:?\s*/, "");
  const message = (messageFromJson(rest) ?? (rest.startsWith("{") ? "" : rest)).slice(0, MAX_CHARS);
  if (!status) return message || "Last request failed";
  return message ? `${statusText(status)}: ${message}` : statusText(status);
}
