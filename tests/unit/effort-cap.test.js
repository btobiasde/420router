// Effort limit of a combo: higher requests are lowered, lower ones pass.
import { describe, expect, it } from "vitest";
import { capEffort, lowerCap } from "../../open-sse/services/effortCap.js";
import { alignSteps, normalizeSteps } from "../../src/lib/combos/steps.js";
import { createStepPlan } from "../../src/sse/services/comboSteps.js";

const node = "openai-compatible-chat-x";
const openscale = { provider: node, model: "deepseek/deepseek-v4.1-flash", baseUrl: "https://api.openscale.so/v1" };
const custom = { provider: node, model: "deepseek-v4.1-flash-1214", baseUrl: "https://api.malibu.tech/v1" };
const go = { provider: "opencode-go", model: "deepseek-v4.1-flash" };
const run = (level, cap, target) => capEffort({ mode: "level", level }, cap, target)?.level ?? level;

describe("capEffort", () => {
  it("lowers max to xhigh where the upstream has it", () => {
    expect(["max", "ultra", "xhigh", "high", "medium", "low"].map((level) => run(level, "xhigh", custom))).toEqual(["xhigh", "xhigh", "xhigh", "high", "medium", "low"]);
  });

  it("never lets an upstream round the limit up", () => {
    for (const target of [openscale, go]) {
      expect(["max", "xhigh", "high", "low"].map((level) => run(level, "xhigh", target))).toEqual(["high", "high", "high", "low"]);
      expect(run("max", "medium", target)).toBe("low");
    }
  });

  it("leaves none, auto, missing effort and missing limits alone", () => {
    expect(capEffort({ mode: "none" }, "xhigh", custom)).toBeNull();
    expect(capEffort({ mode: "auto" }, "xhigh", custom)).toBeNull();
    expect(capEffort(null, "xhigh", custom)).toBeNull();
    expect(capEffort({ mode: "level", level: "max" }, null, custom)).toBeNull();
  });

  it("treats a token budget like the level it stands for", () => {
    expect(capEffort({ mode: "budget", budget: 120000 }, "xhigh", custom)).toEqual({ mode: "level", level: "xhigh" });
    expect(capEffort({ mode: "budget", budget: 2000 }, "xhigh", custom)).toBeNull();
  });
});

describe("limit on combo steps", () => {
  it("is validated and survives a changed model list", () => {
    expect(normalizeSteps([{ model: "a/b", maxEffort: "xhigh" }, { model: "a/c", maxEffort: "max" }])).toEqual([{ model: "a/b", maxEffort: "xhigh" }, { model: "a/c" }]);
    expect(alignSteps([{ model: "a/b", maxEffort: "xhigh" }], ["c/d"])).toEqual([{ model: "c/d", maxEffort: "xhigh" }]);
  });

  it("uses the stricter limit of nested combos", () => {
    expect([lowerCap("xhigh", "high"), lowerCap(null, "high"), lowerCap("low", undefined), lowerCap()]).toEqual(["high", "high", "low", null]);
    expect(createStepPlan([{ model: "m", maxEffort: "xhigh" }], 1, { maxEffort: "medium" }).take("m").maxEffort).toBe("medium");
  });
});
