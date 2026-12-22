export async function requestJson(url, options, fallback) {
  const res = await fetch(url, options);
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.success === false || !json) {
    const error = new Error(json?.message || fallback);
    error.status = res.status;
    throw error;
  }
  return json;
}
