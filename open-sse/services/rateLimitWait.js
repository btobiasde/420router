// What to do when every account of a provider is rate limited.
//
// Short waits are absorbed in the router: a prepaid key whose per-minute
// limit frees in a few seconds should not turn into an error in the client.
// Long waits (Max five_hour / seven_day windows) go back to the client as a
// real 429 with an exact retry-after, so Claude Code can wait and resend
// itself (CLAUDE_CODE_RETRY_WATCHDOG) instead of the router holding a
// connection open for hours.

// Longest wait the router absorbs in place, per request.
export const MAX_INLINE_WAIT_MS = 20 * 1000;
// Small margin so the retry lands after the lock, not on its edge.
export const INLINE_WAIT_MARGIN_MS = 250;

/**
 * @param {string|null} retryAfterIso  earliest lock expiry
 * @param {number} waitedMs            time already spent waiting in this request
 * @returns {number} ms to wait in place, 0 to answer the client now
 */
export function inlineWaitMs(retryAfterIso, waitedMs = 0, nowMs = Date.now()) {
  const until = retryAfterIso ? new Date(retryAfterIso).getTime() : NaN;
  if (!Number.isFinite(until)) return 0;
  const wait = Math.max(0, until - nowMs) + INLINE_WAIT_MARGIN_MS;
  if (waitedMs + wait > MAX_INLINE_WAIT_MS) return 0;
  return wait;
}

/** Resolves after ms, or early (false) when the client went away. */
export function waitOrAbort(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}
