import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file) => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

describe("Auto Spread in the dashboard", () => {
  it("offers the strategy the chat handler understands", () => {
    const row = read("src/app/(dashboard)/dashboard/combos/components/ComboRow.js");
    const value = read("src/sse/services/comboSpread.js").match(/export const SPREAD = "([^"]+)"/)[1];
    expect(row).toContain(`{ value: "${value}", label: "Auto Spread" }`);
    expect(row).toContain(`current === "${value}"`);
  });

  it("keeps the live agent view away from operators", async () => {
    const policy = read("src/lib/auth/operatorPolicy.js");
    expect(policy).toMatch(/combos\/\(\?!presets\|upgrades\|status\)/);
  });
});
