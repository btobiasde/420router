import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value) => createHash("sha256").update(String(value)).digest();

/** Compare two secrets without leaking their content or length through timing. */
export function safeEqual(a, b) {
  if (!a || !b) return false;
  return timingSafeEqual(digest(a), digest(b));
}
