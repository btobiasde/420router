export async function shareFetch(id, secret, path, { method = "GET" } = {}) {
  const res = await fetch(`/api/share/${encodeURIComponent(id)}/${path}`, {
    method,
    cache: "no-store",
    headers: { "X-Share-Secret": secret },
  });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body.data;
  const error = new Error(res.status === 429 ? "Too many requests. The page updates again shortly." : "The data could not be loaded.");
  error.invalid = res.status === 404;
  error.throttled = res.status === 429;
  throw error;
}
