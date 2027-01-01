import { timingSafeEqual } from "node:crypto";

export const DRAIN_TOKEN_HEADER = "x-drain-token";

/** True for the deploy switch on the host. Without DRAIN_TOKEN nothing is allowed. */
export function hasDrainToken(request) {
  const expected = process.env.DRAIN_TOKEN || "";
  const got = request.headers.get(DRAIN_TOKEN_HEADER) || "";
  if (!expected || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}
