const DEFAULT_TTL_MS = 15000;
const cache = new Map();
const inflight = new Map();
const MAX_ENTRIES = 60;

export function peekJson(url) {
  return cache.get(url)?.value;
}

export function primeJson(url, value) {
  if (value == null) return;
  cache.delete(url);
  cache.set(url, { at: Date.now(), value });
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
}

export async function fetchJson(url, { ttl = DEFAULT_TTL_MS, force = false } = {}) {
  const now = Date.now();
  const hit = cache.get(url);
  if (!force && hit && now - hit.at < ttl) return hit.value;
  if (!force && inflight.has(url)) return inflight.get(url);

  const pending = fetch(url)
    .then((res) => (res.ok ? res.json() : null))
    .then((value) => {
      primeJson(url, value);
      return value;
    })
    .catch(() => null)
    .finally(() => inflight.delete(url));

  inflight.set(url, pending);
  return pending;
}

export function invalidateClientFetch(url) {
  if (url) {
    cache.delete(url);
    return;
  }
  cache.clear();
}
