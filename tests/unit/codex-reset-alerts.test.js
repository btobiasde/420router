import { describe, expect, it } from "vitest";
import {
  DEFAULT_CODEX_DISCORD_CONTENT,
  buildDiscordPayload,
  detectResetEvents,
  resolveWebhookUrl,
  sampleResetEvent,
  sanitizeDiscordAlertSettings,
  snapshotFromUsage,
} from "../../src/shared/services/resetAlertModel.js";
import {
  sanitizeCodexDiscordAlerts,
  sendCodexDiscordTest,
} from "../../src/shared/services/codexDiscordAlerts.js";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const ROLE = "123456789012345678";
const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcDEF123_-.";
const CODEX = { weeklyKey: "weekly", sessionKey: "session", accountName: "Codex-A", provider: "Codex" };

function usage({ sessionUsed = 10, sessionResetAt = "2026-12-20T13:00:00.000Z", weeklyUsed = 80, weeklyResetAt = "2026-12-25T12:00:00.000Z" } = {}) {
  return {
    quotas: {
      session: { used: sessionUsed, total: 100, resetAt: sessionResetAt },
      weekly: { used: weeklyUsed, total: 100, resetAt: weeklyResetAt },
    },
  };
}

function baseline(usageData) {
  return snapshotFromUsage(usageData, { weeklyKey: "weekly", sessionKey: "session" });
}

describe("detectResetEvents for Codex", () => {
  it("reports an early weekly reset", () => {
    const previous = baseline(usage());
    const events = detectResetEvents(previous, usage({ weeklyUsed: 0, weeklyResetAt: "2027-01-01T12:00:00.000Z" }), NOW, CODEX);
    expect(events.map((event) => event.type)).toEqual(["weekly_reset"]);
    expect(events[0].summaryLine).toBe("Codex-A: Weekly 80% → 0%");
    expect(events[0].fields.find((field) => field.name === "Window").value).toBe("Weekly");
    expect(events[0].fields.find((field) => field.name === "Usage").value).toBe("80% → 0%");
    expect(events[0].color).toBe(0x34e3a0);
  });

  it("stays quiet on a normal weekly rollover at resetAt", () => {
    const previous = baseline(usage({ weeklyResetAt: "2026-12-20T11:55:00.000Z" }));
    const events = detectResetEvents(previous, usage({ weeklyUsed: 0, weeklyResetAt: "2026-12-27T11:55:00.000Z" }), NOW, CODEX);
    expect(events).toEqual([]);
  });

  it("ignores a normal 5h session rollover", () => {
    const previous = baseline(usage({ sessionUsed: 90, sessionResetAt: "2026-12-20T12:05:00.000Z" }));
    const events = detectResetEvents(previous, usage({ sessionUsed: 0, sessionResetAt: "2026-12-20T17:05:00.000Z" }), NOW, CODEX);
    expect(events).toEqual([]);
  });

  it("reports a session window cut short", () => {
    const previous = baseline(usage({ sessionUsed: 70, sessionResetAt: "2026-12-20T16:00:00.000Z" }));
    const events = detectResetEvents(previous, usage({ sessionUsed: 0, sessionResetAt: "2026-12-20T17:00:00.000Z" }), NOW, CODEX);
    expect(events.map((event) => event.type)).toEqual(["session_reset"]);
    expect(events[0].summaryLine).toBe("Codex-A: Session 70% → 0%");
  });

  it("handles prefixed plan windows", () => {
    const previous = baseline({
      quotas: {
        spark_weekly: { used: 60, resetAt: "2026-12-24T12:00:00.000Z" },
        spark_session: { used: 20, resetAt: "2026-12-20T15:00:00.000Z" },
      },
    });
    const events = detectResetEvents(
      previous,
      { quotas: { spark_weekly: { used: 0, resetAt: "2026-12-31T12:00:00.000Z" }, spark_session: { used: 20, resetAt: "2026-12-20T15:00:00.000Z" } } },
      NOW,
      CODEX,
    );
    expect(events).toHaveLength(1);
    expect(events[0].fields.find((field) => field.name === "Window").value).toBe("Spark Weekly");
  });

  it("needs a real drop and a real shift", () => {
    const smallDrop = detectResetEvents(
      baseline(usage({ weeklyUsed: 30 })),
      usage({ weeklyUsed: 20, weeklyResetAt: "2027-01-01T12:00:00.000Z" }),
      NOW,
      CODEX,
    );
    const smallShift = detectResetEvents(
      baseline(usage({ weeklyUsed: 80 })),
      usage({ weeklyUsed: 0, weeklyResetAt: "2026-12-25T12:30:00.000Z" }),
      NOW,
      CODEX,
    );
    expect(smallDrop).toEqual([]);
    expect(smallShift).toEqual([]);
  });

  it("ignores the first snapshot and an error read", () => {
    expect(detectResetEvents(null, usage(), NOW, CODEX)).toEqual([]);
    expect(detectResetEvents(baseline(usage()), { message: "unavailable" }, NOW, CODEX)).toEqual([]);
  });
});

describe("Codex Discord payload", () => {
  it("pings roles and limits mentions", () => {
    const payload = buildDiscordPayload({
      content: DEFAULT_CODEX_DISCORD_CONTENT,
      roleIds: ROLE,
      events: [sampleResetEvent({ provider: "Codex", windowLabel: "Weekly" })],
    });
    expect(payload.content.startsWith(`<@&${ROLE}> Codex limits just reset early.`)).toBe(true);
    expect(payload.content).toContain("Example: Weekly 87% → 0%");
    expect(payload.allowed_mentions).toEqual({ parse: [], roles: [ROLE] });
    expect(payload.embeds[0].title).toBe("Codex Weekly-Reset");
    expect(payload.embeds[0].fields.map((field) => field.name)).toContain("Reset (Europe/Berlin)");
  });

  it("does not duplicate a mention already in the message", () => {
    const payload = buildDiscordPayload({ content: `<@&${ROLE}> manuell`, roleIds: ROLE, events: [] });
    expect(payload.content).toBe(`<@&${ROLE}> manuell`);
  });
});

describe("Codex webhook settings", () => {
  it("falls back to the Claude webhook when its own URL is empty", () => {
    expect(resolveWebhookUrl("", WEBHOOK)).toBe(WEBHOOK);
    expect(resolveWebhookUrl("", "")).toBe("");
    expect(resolveWebhookUrl(WEBHOOK, "https://discord.com/api/webhooks/1/other")).toBe(WEBHOOK);
    const config = sanitizeCodexDiscordAlerts({ enabled: true, webhookUrl: "", roleIds: ROLE });
    expect(config.enabled).toBe(true);
    expect(config.webhookUrl).toBe("");
    expect(config.content).toBe(DEFAULT_CODEX_DISCORD_CONTENT);
  });

  it("rejects foreign webhook hosts and bad role ids", () => {
    expect(() => sanitizeCodexDiscordAlerts({ enabled: true, webhookUrl: "https://evil.example/api/webhooks/1/abc" })).toThrow(/discord\.com/);
    expect(() => sanitizeCodexDiscordAlerts({ enabled: true, webhookUrl: "http://discord.com/api/webhooks/1/abc" })).toThrow(/discord\.com/);
    expect(() => sanitizeCodexDiscordAlerts({ enabled: false, roleIds: "admins" })).toThrow(/role/i);
    expect(() => sanitizeDiscordAlertSettings({ enabled: true, webhookUrl: "https://evil.example/api/webhooks/1/abc" }, { defaultContent: "x" })).toThrow(/discord\.com/);
  });

  it("accepts discordapp.com and normalizes role ids", () => {
    expect(sanitizeCodexDiscordAlerts({
      enabled: true,
      webhookUrl: "https://discordapp.com/api/webhooks/99/token/",
      roleIds: `${ROLE}, ${ROLE} 223456789012345678`,
    })).toEqual({
      enabled: true,
      webhookUrl: "https://discordapp.com/api/webhooks/99/token/",
      webhooks: [{ id: "default", name: "Webhook 1", url: "https://discordapp.com/api/webhooks/99/token/" }],
      roleIds: `${ROLE}, 223456789012345678`,
      content: DEFAULT_CODEX_DISCORD_CONTENT,
    });
  });

  it("requires a webhook for the test send", async () => {
    await expect(sendCodexDiscordTest({ content: "hi" }, "")).rejects.toThrow(/webhook/i);
  });
});

describe("Codex session jitter", () => {
  it("needs more than jitter to call a session reset", () => {
    const previous = baseline(usage({ sessionUsed: 40, sessionResetAt: "2026-12-20T16:00:00.000Z" }));
    expect(detectResetEvents(previous, usage({ sessionUsed: 0, sessionResetAt: "2026-12-20T16:00:00.248Z" }), NOW, CODEX)).toEqual([]);
  });
});
