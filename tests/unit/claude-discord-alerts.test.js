import { describe, expect, it } from "vitest";
import {
  buildDiscordPayload,
  detectClaudeAlertEvents,
  sanitizeClaudeDiscordAlerts,
  snapshotFromUsage,
} from "../../src/shared/services/claudeDiscordAlertModel.js";

const NOW = Date.parse("2026-11-20T12:00:00Z");
const ROLE = "123456789012345678";
const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcDEF123_-.";

function weeklyUsage(used, resetAt, grants = []) {
  return {
    quotas: {
      "weekly (7d)": { used, total: 100, resetAt },
      "session (5h)": { used: 90, total: 100, resetAt: "2026-11-20T14:00:00.000Z" },
    },
    resetCredits: { grants },
  };
}

function baseline(used, resetAt, grants = {}) {
  return { weeklyUsed: used, weeklyResetAt: resetAt, grants };
}

describe("detectClaudeAlertEvents", () => {
  it("reports an early weekly reset", () => {
    const events = detectClaudeAlertEvents(
      baseline(80, "2026-11-25T12:00:00.000Z"),
      weeklyUsage(4, "2026-12-02T12:00:00.000Z"),
      NOW,
      "Ada",
    );
    expect(events.map((event) => event.type)).toEqual(["weekly_reset"]);
    expect(events[0].summaryLine).toBe("Ada: Weekly 80% → 4%");
    expect(events[0].description).toContain("Ada");
  });

  it("stays quiet when the weekly reset happens at the announced time", () => {
    const events = detectClaudeAlertEvents(
      baseline(80, "2026-11-20T11:00:00.000Z"),
      weeklyUsage(0, "2026-11-27T11:00:00.000Z"),
      NOW,
      "Ada",
    );
    expect(events).toEqual([]);
  });

  it("ignores the 5-hour window", () => {
    const resetAt = "2026-11-27T12:00:00.000Z";
    const events = detectClaudeAlertEvents(
      baseline(40, resetAt),
      weeklyUsage(40, resetAt),
      NOW,
      "Ada",
    );
    expect(events).toEqual([]);
  });

  it("reports a new reset token and an increased balance", () => {
    const resetAt = "2026-11-27T12:00:00.000Z";
    const created = detectClaudeAlertEvents(
      baseline(40, resetAt),
      weeklyUsage(40, resetAt, [{ id: "g1", label: "Free", resetsLeft: 2, usableNow: true, clears: ["seven_day", "five_hour"] }]),
      NOW,
      "Ada",
    );
    expect(created.map((event) => event.type)).toEqual(["reset_token"]);
    expect(created[0].summaryLine).toContain("Free");
    expect(created[0].fields.find((field) => field.name === "Resets").value).toBe("Weekly (all models) + Session");

    const increased = detectClaudeAlertEvents(
      baseline(40, resetAt, { g1: 1 }),
      weeklyUsage(40, resetAt, [{ id: "g1", label: "Free", resetsLeft: 3, usableNow: false, clears: ["five_hour"] }]),
      NOW,
      "Ada",
    );
    expect(increased[0].summaryLine).toContain("1 → 3");
    expect(increased[0].fields.find((field) => field.name === "Note").value).toContain("limit");
  });

  it("does not treat a redeemed token as an early weekly reset", () => {
    const events = detectClaudeAlertEvents(
      baseline(80, "2026-11-25T12:00:00.000Z", { g1: 1 }),
      weeklyUsage(0, "2026-12-02T12:00:00.000Z", [{ id: "g1", resetsLeft: 0, clears: ["seven_day"] }]),
      NOW,
      "Ada",
    );
    expect(events).toEqual([]);
  });

  it("ignores a paused grant until it can be used", () => {
    const resetAt = "2026-11-27T12:00:00.000Z";
    const paused = detectClaudeAlertEvents(
      baseline(10, resetAt),
      weeklyUsage(10, resetAt, [{ id: "g1", resetsLeft: 1, paused: true }]),
      NOW,
      "Ada",
    );
    expect(paused).toEqual([]);
    const usable = detectClaudeAlertEvents(
      snapshotFromUsage(weeklyUsage(10, resetAt, [{ id: "g1", resetsLeft: 1, paused: true }]), NOW),
      weeklyUsage(10, resetAt, [{ id: "g1", label: "Free", resetsLeft: 1, usableNow: true, clears: ["seven_day"] }]),
      NOW,
      "Ada",
    );
    expect(usable.map((event) => event.type)).toEqual(["reset_token"]);
  });

  it("remembers the first snapshot and ignores a usage error", () => {
    expect(detectClaudeAlertEvents(null, weeklyUsage(10, "2026-11-27T12:00:00.000Z"), NOW)).toEqual([]);
    expect(detectClaudeAlertEvents(baseline(80, "2026-11-25T12:00:00.000Z"), { message: "rate limited" }, NOW)).toEqual([]);
  });

  it("requires a real jump and a real drop", () => {
    const soon = detectClaudeAlertEvents(
      baseline(80, "2026-11-20T12:20:00.000Z"),
      weeklyUsage(0, "2026-11-27T12:20:00.000Z"),
      NOW,
      "Ada",
    );
    const smallShift = detectClaudeAlertEvents(
      baseline(80, "2026-11-25T12:00:00.000Z"),
      weeklyUsage(0, "2026-11-25T12:30:00.000Z"),
      NOW,
      "Ada",
    );
    const smallDrop = detectClaudeAlertEvents(
      baseline(30, "2026-11-25T12:00:00.000Z"),
      weeklyUsage(20, "2026-12-02T12:00:00.000Z"),
      NOW,
      "Ada",
    );
    const lightAccount = detectClaudeAlertEvents(
      baseline(18, "2026-11-25T12:00:00.000Z"),
      weeklyUsage(4, "2026-12-02T12:00:00.000Z"),
      NOW,
      "Ada",
    );
    expect(soon).toEqual([]);
    expect(smallShift).toEqual([]);
    expect(smallDrop).toEqual([]);
    expect(lightAccount).toHaveLength(1);
  });
});

describe("buildDiscordPayload", () => {
  it("mentions roles, keeps custom text, and fills the summary", () => {
    const payload = buildDiscordPayload({
      content: "Claude limits just reset.\n{summary}",
      roleIds: ROLE,
      events: [{
        type: "weekly_reset",
        summaryLine: "Ada: Weekly 80% → 4%",
        title: "Claude Weekly-Reset",
        description: "Ada was reset before the announced time.",
        color: 0x3b82f6,
        fields: [{ name: "Account", value: "Ada" }],
      }],
    });
    expect(payload.content).toBe(`<@&${ROLE}> Claude limits just reset.\nAda: Weekly 80% → 4%`);
    expect(payload.allowed_mentions).toEqual({ parse: [], roles: [ROLE] });
    expect(payload.embeds[0].title).toBe("Claude Weekly-Reset");
  });

  it("does not duplicate a mention already written in the message", () => {
    const payload = buildDiscordPayload({
      content: `<@&${ROLE}> selbst geschrieben`,
      roleIds: ROLE,
      events: [],
    });
    expect(payload.content).toBe(`<@&${ROLE}> selbst geschrieben`);
  });
});

describe("sanitizeClaudeDiscordAlerts", () => {
  it("accepts a Discord webhook and role ids", () => {
    expect(sanitizeClaudeDiscordAlerts({
      enabled: true,
      webhookUrl: WEBHOOK,
      roleIds: `${ROLE}, ${ROLE} 223456789012345678`,
      content: "  Hallo  ",
    })).toEqual({
      enabled: true,
      webhookUrl: WEBHOOK,
      webhooks: [{ id: "default", name: "Webhook 1", url: WEBHOOK }],
      roleIds: `${ROLE}, 223456789012345678`,
      content: "Hallo",
    });
    expect(sanitizeClaudeDiscordAlerts({
      enabled: false,
      webhookUrl: "https://discordapp.com/api/webhooks/99/token/",
      roleIds: "",
      content: "",
    }).content).toContain("{summary}");
  });

  it("rejects other hosts, a missing url, and bad role ids", () => {
    expect(() => sanitizeClaudeDiscordAlerts({ enabled: true, webhookUrl: "https://evil.example/api/webhooks/1/abc" })).toThrow(/discord\.com/);
    expect(() => sanitizeClaudeDiscordAlerts({ enabled: true, webhookUrl: "" })).toThrow(/required/);
    expect(() => sanitizeClaudeDiscordAlerts({ enabled: false, webhookUrl: WEBHOOK, roleIds: "admins" })).toThrow(/role/i);
  });
});

describe("events carry what the event log needs", () => {
  it("names the grant and ignores grants in a header reading", () => {
    const resetAt = "2026-11-27T12:00:00.000Z";
    const [event] = detectClaudeAlertEvents(baseline(40, resetAt), weeklyUsage(40, resetAt, [{ id: "g1", resetsLeft: 1 }]), NOW, "Ada");
    expect(event.grantId).toBe("g1");
    const headers = { ...weeklyUsage(0, "2026-12-02T12:00:00.000Z"), resetCredits: undefined, source: "headers" };
    const early = detectClaudeAlertEvents(baseline(80, "2026-11-25T12:00:00.000Z", { g1: 1 }), headers, NOW, "Ada");
    expect(early.map((item) => item.windowName)).toEqual(["weekly"]);
  });
});
