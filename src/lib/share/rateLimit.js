export const SHARE_READ_RATE = Object.freeze({ windowMs: 60 * 1000, max: 60 });
export const SHARE_REGENERATE_RATE = Object.freeze({ windowMs: 60 * 60 * 1000, max: 3 });

const MAX_BUCKETS = 5000;
const buckets = new Map();

function prune(now) {
  for (const [key, bucket] of buckets) {
    if (bucket.windowStart + SHARE_REGENERATE_RATE.windowMs <= now) buckets.delete(key);
  }
  if (buckets.size >= MAX_BUCKETS) buckets.clear();
}

export function takeShareRateSlot(scope, ip, linkId, { windowMs, max }, now = Date.now()) {
  const key = `${scope}|${ip || "unknown"}|${linkId || "-"}`;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let bucket = buckets.get(key);
  if (!bucket || bucket.windowStart !== windowStart) {
    if (buckets.size >= MAX_BUCKETS) prune(now);
    bucket = { windowStart, count: 0 };
    buckets.set(key, bucket);
  }
  if (bucket.count >= max) {
    const retryAfter = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
    return { ok: false, retryAfter };
  }
  bucket.count += 1;
  return { ok: true, remaining: max - bucket.count };
}

export function resetShareRateLimits() {
  buckets.clear();
}
