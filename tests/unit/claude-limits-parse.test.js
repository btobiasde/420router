import { describe, expect, it } from "vitest";
import { parseClaudeLimits, parseClaudeResetGrants, parseWeeklyBreakdown } from "../../open-sse/services/usage/claude.js";
import { isGrantUsable, grantState, clearsLabel, usableGrants } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/claudeResets.js";

// Shapes copied from a real /api/oauth/usage?cedar_ember=1 response.
// Note is_active: only the binding window is true; weekly rows are false
// while still being real limits.
const LIMITS = [
  { kind: "session", group: "session", percent: 35, severity: "normal", resets_at: "2026-11-21T13:50:00+00:00", scope: null, is_active: true },
  { kind: "weekly_all", group: "weekly", percent: 35, severity: "normal", resets_at: "2026-11-26T16:00:00+00:00", scope: null, is_active: false },
  { kind: "weekly_scoped", group: "weekly", percent: 9, severity: "normal", resets_at: "2026-11-26T16:00:00+00:00", scope: { model: { id: null, display_name: "Fable" }, surface: null }, is_active: false },
];
const SHARES = [{ limit_index: 2, used_percent_of_weekly: 5, allowance_percent_of_weekly: 50 }];

describe("parseClaudeLimits", () => {
  it("keeps weekly rows even when is_active is false", () => {
    expect(parseClaudeLimits(LIMITS, SHARES).map((l) => l.kind)).toEqual(["session", "weekly_all", "weekly_scoped"]);
  });

  it("maps is_active to binding, not to validity", () => {
    const byKind = Object.fromEntries(parseClaudeLimits(LIMITS, SHARES).map((l) => [l.kind, l.binding]));
    expect(byKind).toEqual({ session: true, weekly_all: false, weekly_scoped: false });
  });

  it("attaches the model's share of the weekly limit by limit_index", () => {
    const fable = parseClaudeLimits(LIMITS, SHARES).find((l) => l.kind === "weekly_scoped");
    expect(fable.model.name).toBe("Fable");
    expect(fable.percent).toBe(9);
    expect(fable.shareOfWeekly).toEqual({ used: 5, allowance: 50 });
  });

  it("links shares by original array index even after sorting", () => {
    const reordered = [LIMITS[2], LIMITS[0], LIMITS[1]];
    const shares = [{ limit_index: 0, used_percent_of_weekly: 7, allowance_percent_of_weekly: 40 }];
    const fable = parseClaudeLimits(reordered, shares).find((l) => l.kind === "weekly_scoped");
    expect(fable.shareOfWeekly).toEqual({ used: 7, allowance: 40 });
  });

  it("has no share when the payload carries none", () => {
    expect(parseClaudeLimits(LIMITS).find((l) => l.kind === "weekly_scoped").shareOfWeekly).toBeNull();
  });

  it("keeps each window's reset time", () => {
    const r = parseClaudeLimits(LIMITS, SHARES);
    expect(r[0].resetsAt).toBe("2026-11-21T13:50:00+00:00");
    expect(r[1].resetsAt).toBe("2026-11-26T16:00:00+00:00");
  });

  it("clamps percent and drops unknown kinds", () => {
    const rows = parseClaudeLimits([{ kind: "session", percent: 140 }, { kind: "weekly_all", percent: -5 }, { kind: "spend_cap", percent: 10 }, { kind: "weekly_all" }, null]);
    expect(rows.map((r) => [r.kind, r.percent])).toEqual([["session", 100], ["weekly_all", 0]]);
  });

  it("returns an empty list for missing input", () => {
    expect(parseClaudeLimits(undefined)).toEqual([]);
  });
});

describe("parseWeeklyBreakdown", () => {
  it("reads usage by surface", () => {
    const b = parseWeeklyBreakdown({
      window_started_at: "2026-11-19T16:00:00+00:00",
      rows: [{ key: "claude_code", display_name: "Claude Code", percent: 100, percent_of_limit: 35 }, { key: "chat", display_name: "Chats", percent_of_limit: 0 }],
    });
    expect(b.rows).toEqual([
      { key: "claude_code", name: "Claude Code", percentOfLimit: 35 },
      { key: "chat", name: "Chats", percentOfLimit: 0 },
    ]);
  });

  it("is null without rows", () => {
    expect(parseWeeklyBreakdown(null)).toBeNull();
    expect(parseWeeklyBreakdown({ rows: [] })).toBeNull();
  });
});

describe("reset grants", () => {
  const NOW = new Date("2026-11-21T10:00:00Z").getTime();
  const BLOCK = {
    eligible: true,
    next_grant_id: "full-reset-2611",
    weekly_resets_at: "2026-11-26T16:00:00+00:00",
    grants: [
      { id: "full-reset-2611", label: "One full limit reset", resets_left: 1, resets_total: 1, clears: ["five_hour", "seven_day", "seven_day_overage_included"], ends_at: "2026-12-10T22:00:00+00:00", usable_now: true },
      { id: "launch-2610-fable", label: "Fable reset", resets_left: 0, resets_total: 1, clears: ["five_hour"], usable_now: false },
      { id: "launch-2610-fable-6mo", label: "Fable reset 6mo", resets_left: 1, resets_total: 1, clears: ["five_hour", "seven_day_overage_included"], ends_at: "2027-03-09T07:59:00+00:00", usable_now: true },
      { id: "at-limit", label: "Only at limit", resets_left: 1, resets_total: 1, clears: ["five_hour"], usable_now: false, use_requires_limit: true },
    ],
  };
  const parsed = parseClaudeResetGrants(BLOCK);

  it("lists every grant including used ones", () => {
    expect(parsed.grants.map((g) => g.id)).toEqual(["full-reset-2611", "launch-2610-fable", "launch-2610-fable-6mo", "at-limit"]);
  });

  it("offers only grants that can be spent right now", () => {
    expect(usableGrants(parsed, NOW).map((g) => g.id)).toEqual(["full-reset-2611", "launch-2610-fable-6mo"]);
  });

  it("refuses used, expired, paused or not-yet-started grants", () => {
    const base = { resetsLeft: 1, usableNow: true };
    expect(isGrantUsable({ ...base, resetsLeft: 0 }, NOW)).toBe(false);
    expect(isGrantUsable({ ...base, endsAt: "2026-11-01T00:00:00Z" }, NOW)).toBe(false);
    expect(isGrantUsable({ ...base, paused: true }, NOW)).toBe(false);
    expect(isGrantUsable({ ...base, startsAt: "2026-12-01T00:00:00Z" }, NOW)).toBe(false);
    expect(isGrantUsable({ ...base }, NOW)).toBe(true);
  });

  it("labels the state", () => {
    expect(grantState(parsed.grants[0], NOW).label).toBe("Available");
    expect(grantState(parsed.grants[1], NOW).label).toBe("Used");
    expect(grantState(parsed.grants[3], NOW).label).toBe("Only at limit");
  });

  it("names what a grant refills", () => {
    expect(clearsLabel(["five_hour", "seven_day", "seven_day_overage_included"])).toBe("session + weekly (all models) + weekly incl. overage");
    expect(clearsLabel([])).toBe("");
  });
});
