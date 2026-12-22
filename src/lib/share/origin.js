function trimTrailingSlashes(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

// Same resolution order as the other absolute-URL builders in the app:
// configured base URL first, then forwarded headers, then the request host.
export function getShareOrigin(request) {
  const configured = process.env.BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || "";
  if (configured) return trimTrailingSlashes(configured);

  const forwardedProto = request?.headers?.get?.("x-forwarded-proto") || "";
  const forwardedHost = request?.headers?.get?.("x-forwarded-host") || "";
  const host = forwardedHost || request?.headers?.get?.("host") || "";
  if (host) {
    let urlProtocol = "http:";
    try {
      urlProtocol = new URL(request.url).protocol || "http:";
    } catch {}
    const protocol = (forwardedProto || urlProtocol).replace(/:$/, "");
    return `${protocol}://${host}`.replace(/\/+$/, "");
  }
  try {
    return trimTrailingSlashes(new URL(request.url).origin);
  } catch {
    return "";
  }
}
