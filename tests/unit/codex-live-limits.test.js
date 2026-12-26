import { describe, expect, it } from "vitest";
import { codexLimits } from "@/lib/insights/codexLimits.js";

const NOW = Date.parse("2026-12-26T04:06:16Z");
const WEEKLY_RESET = "2027-01-01T22:50:18.000Z";
const SESSION_RESET = "2026-12-26T08:50:26.000Z";

describe("Codex limits on the Live page", () => {
  it("puts the exhausted window first", () => {
    const limits = codexLimits({
      session: { used: 100, resetAt: SESSION_RESET, long: false },
      weekly: { used: 34, resetAt: WEEKLY_RESET, long: true },
      tokens: { count: 0 }, readAt: NOW,
    }, NOW);
    expect(limits).toEqual([
      { kind: "session", percent: 100, severity: "high", resetsAt: SESSION_RESET },
      { kind: "weekly_all", percent: 34, severity: null, resetsAt: WEEKLY_RESET },
    ]);
  });

  it("labels a week-long window as weekly, clears a passed one and survives no reading", () => {
    expect(codexLimits({ session: { used: 80, resetAt: WEEKLY_RESET, long: true } }, NOW)[0]).toMatchObject({ kind: "weekly_all", severity: "warning" });
    expect(codexLimits({ session: { used: 100, resetAt: "2026-12-26T04:00:00Z" } }, NOW)[0]).toEqual({ kind: "session", percent: 0, severity: null, resetsAt: null });
    expect(codexLimits(undefined, NOW)).toEqual([]);
  });
});
