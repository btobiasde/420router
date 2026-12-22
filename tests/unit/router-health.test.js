import { describe, it, expect } from "vitest";
import { getRouterHealth } from "../../open-sse/services/routerHealth.js";

describe("router health", () => {
  it("reports process metrics without throwing", () => {
    const h = getRouterHealth();
    expect(h.uptimeS).toBeGreaterThanOrEqual(0);
    expect(h.rssMb).toBeGreaterThan(0);
    expect(h).toHaveProperty("loopLagP99Ms");
    expect(h).toHaveProperty("cpuPctAvg1m");
  });
});
