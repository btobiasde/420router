import { describe, it, expect } from "vitest";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";

describe("Kiro auto vision capabilities", () => {
  it("marks kiro/auto as vision-capable", () => {
    expect(getCapabilitiesForModel("kiro", "auto").vision).toBe(true);
  });
});
