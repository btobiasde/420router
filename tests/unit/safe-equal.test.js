import { describe, it, expect } from "vitest";
import { safeEqual } from "../../src/lib/auth/safeEqual.js";

describe("safeEqual", () => {
  it("accepts only identical, non-empty values", () => {
    expect(safeEqual("secret", "secret")).toBe(true);
    expect(safeEqual("secret", "secret2")).toBe(false);
    expect(safeEqual("", "")).toBe(false);
    expect(safeEqual(undefined, undefined)).toBe(false);
  });
});
