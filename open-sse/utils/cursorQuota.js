export function isCursorQuotaError(jsonError) {
  const code = jsonError?.error?.details?.[0]?.debug?.error
    || jsonError?.error?.code
    || "";
  const msg = String(
    jsonError?.error?.details?.[0]?.debug?.details?.title
    || jsonError?.error?.details?.[0]?.debug?.details?.detail
    || jsonError?.error?.message
    || ""
  );
  // Stale client builds come back as "Update Required" with the vision-preview
  // code. That is not account quota and must not start the backoff ladder.
  if (/update required/i.test(msg)) return false;
  return code === "resource_exhausted"
    || code === "ERROR_GPT_4_VISION_PREVIEW_RATE_LIMIT"
    || jsonError?.error?.type === "rate_limit_error"
    || /rate.?limit/i.test(msg);
}
