import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const fsx = require("node:fs");
  const dir = fsx.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "9router-events-"));
  process.env.DATA_DIR = dir;
  return {
    dir,
    requireAdmin: vi.fn(),
    connections: [],
    settings: {},
    usage: vi.fn(),
  };
});

vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: mocks.requireAdmin, readSession: vi.fn() }));
vi.mock("@/lib/localDb", () => ({
  getProviderConnections: vi.fn(async ({ provider }) => mocks.connections.filter((c) => c.provider === provider)),
  getProviderConnectionById: vi.fn(async (id) => mocks.connections.find((c) => c.id === id)),
  getSettings: vi.fn(async () => mocks.settings),
  updateSettings: vi.fn(async (patch) => (mocks.settings = { ...mocks.settings, ...patch })),
}));
vi.mock("open-sse/services/usage.js", () => ({ getUsageForProvider: mocks.usage }));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: vi.fn(async () => ({})) }));
vi.mock("@/app/api/usage/[connectionId]/route.js", () => ({
  refreshAndUpdateCredentials: vi.fn(async (connection) => ({ connection })),
}));

const claude = await import("../../src/shared/services/claudeDiscordAlerts.js");
const codex = await import("../../src/shared/services/codexDiscordAlerts.js");
const reader = await import("../../src/shared/services/claudeUsageReader.js");
const model = await import("../../src/shared/services/resetAlertModel.js");
const repo = await import("../../src/lib/db/repos/eventsRepo.js");
const { getAdapter } = await import("../../src/lib/db/driver.js");

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const HOOK = "https://discord.com/api/webhooks/111/secretAAA";
const HOOK_B = "https://discord.com/api/webhooks/222/secretBBB";
const HOOK_C = "https://discord.com/api/webhooks/333/secretCCC";
const at = (offset) => new Date(NOW + offset).toISOString();
const ok = () => ({ status: 204, ok: true });

let counter = 0;
let id;
let fetchMock;

function claudeUsage(used, resetAt, grants = [], session = null) {
  return {
    quotas: {
      "weekly (7d)": { used, resetAt },
      ...(session ? { "session (5h)": session } : {}),
    },
    resetCredits: { grants },
  };
}

const readClaude = (usage) => claude.observeClaudeUsage({ id, name: "Ada", usage });
const readCodex = (quotas, resetCredits) => codex.observeCodexUsage({ id, name: "Cody", usage: { quotas, resetCredits } });
const types = (events) => events.map((event) => event.type).sort();
const stored = async () => (await repo.listEvents({ connectionId: id, pageSize: 100 })).items;

let firstAdapter;

beforeAll(async () => {
  firstAdapter = await getAdapter();
});

beforeEach(() => {
  id = `acc-${++counter}`;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  fetchMock = vi.fn(async () => ok());
  vi.stubGlobal("fetch", fetchMock);
  claude.configureClaudeDiscordAlerts({});
  codex.configureCodexDiscordAlerts({});
  mocks.connections.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  global._dbAdapter?.instance?.close?.();
  firstAdapter?.close?.();
  fs.rmSync(mocks.dir, { recursive: true, force: true, maxRetries: 3 });
});

describe("weekly resets", () => {
  it("records a regular reset at the old deadline", async () => {
    await readClaude(claudeUsage(80, at(-HOUR)));
    const events = await readClaude(claudeUsage(0, at(7 * DAY - HOUR)));
    expect(types(events)).toEqual(["weekly_reset"]);
    const [row] = await stored();
    expect(row.timestamp).toBe(at(-HOUR));
    expect(row.title).toBe("Weekly limit reset");
    expect(row.detail).toMatchObject({ usedBefore: 80, usedAfter: 0, oldResetAt: at(-HOUR), noticedAt: at(0) });
  });

  it("never turns jitter into an event", async () => {
    await readClaude(claudeUsage(80, at(DAY)));
    for (const offset of [100, 248, 0, -300]) {
      expect(await readClaude(claudeUsage(80, at(DAY + offset)))).toEqual([]);
    }
    await readClaude(claudeUsage(3, at(DAY)));
    expect(await stored()).toEqual([]);
  });

  it("records an early reset with the lead time", async () => {
    await readClaude(claudeUsage(80, at(3 * DAY + 4 * HOUR)));
    const events = await readClaude(claudeUsage(2, at(7 * DAY)));
    expect(types(events)).toEqual(["weekly_reset_early"]);
    expect(events[0].title).toBe("Reset early, 3 d 4 h before the planned time");
  });

  it("creates only the last reset after weeks offline", async () => {
    await readClaude(claudeUsage(80, at(-22 * DAY)));
    const events = await readClaude(claudeUsage(5, at(6 * DAY)));
    expect(types(events)).toEqual(["weekly_reset"]);
    expect(events[0].timestamp).toBe(at(-DAY));
  });

  it("keeps the old deadline while upstream reports none", async () => {
    await readClaude(claudeUsage(80, at(-HOUR)));
    expect(await readClaude(claudeUsage(0, null))).toEqual([]);
    expect(types(await readClaude(claudeUsage(1, at(7 * DAY))))).toEqual(["weekly_reset"]);
  });

  it("ignores a normal session rollover and records an early one", async () => {
    const week = at(5 * DAY);
    await readClaude(claudeUsage(10, week, [], { used: 90, resetAt: at(5 * 60 * 1000) }));
    expect(await readClaude(claudeUsage(10, week, [], { used: 0, resetAt: at(5 * HOUR) }))).toEqual([]);
    await readClaude(claudeUsage(10, week, [], { used: 70, resetAt: at(3 * HOUR) }));
    const events = await readClaude(claudeUsage(10, week, [], { used: 0, resetAt: at(5 * HOUR) }));
    expect(types(events)).toEqual(["session_reset_early"]);
  });
});

describe("reset tokens and limits", () => {
  const week = at(5 * DAY);
  const grant = (resetsLeft, extra = {}) => ({ id: "g1", label: "Frei", resetsLeft, endsAt: at(2 * DAY), clears: ["seven_day"], ...extra });

  it("records received and used tokens, not expired ones", async () => {
    await readClaude(claudeUsage(40, week));
    const received = await readClaude(claudeUsage(40, week, [grant(1)]));
    expect(types(received)).toEqual(["reset_token_received"]);
    expect(received[0].title).toBe("Received a reset token: Frei");
    expect(received[0].detail).toMatchObject({ left: 1, expiresAt: at(2 * DAY), clears: ["seven_day"] });
    const used = await readClaude(claudeUsage(0, at(7 * DAY), [grant(0)]));
    expect(types(used)).toEqual(["reset_token_used"]);

    id = `acc-${++counter}`;
    await readClaude(claudeUsage(40, week, [grant(1)]));
    vi.setSystemTime(NOW + 3 * DAY);
    expect(await readClaude(claudeUsage(40, week, []))).toEqual([]);
  });

  it("needs a usage drop when the grant block is missing", async () => {
    await readClaude(claudeUsage(40, week, [grant(1)]));
    expect(await readClaude(claudeUsage(40, week, []))).toEqual([]);
  });

  it("records a reached weekly limit once per window", async () => {
    await readClaude(claudeUsage(90, week));
    expect(types(await readClaude(claudeUsage(100, week)))).toEqual(["weekly_limit_reached"]);
    await readClaude(claudeUsage(99, week));
    expect(await readClaude(claudeUsage(100, at(5 * DAY + 248)))).toEqual([]);
    expect(await stored()).toHaveLength(1);
  });

  it("handles Codex token counts", async () => {
    const quotas = { weekly: { used: 40, resetAt: week } };
    const tokens = (availableCount, expiries) => ({ availableCount, ...(expiries ? { expiries } : {}) });
    await readCodex(quotas, tokens(0));
    expect(types(await readCodex(quotas, tokens(2, [at(DAY), at(9 * DAY)])))).toEqual(["reset_token_received"]);
    vi.setSystemTime(NOW + 2 * DAY);
    expect(await readCodex(quotas, tokens(1))).toEqual([]);
    await readCodex(quotas, tokens(1, [at(9 * DAY)]));
    expect(await readCodex(quotas, { availableCount: 0, unknown: true })).toEqual([]);
    expect(types(await readCodex(quotas, tokens(0)))).toEqual(["reset_token_used"]);
  });
});

describe("Codex early reset confirmation", () => {
  const minute = 60 * 1000;
  const primary = (used, resetAt) => ({ session: { used, resetAt, windowSeconds: 7 * DAY / 1000 } });

  it("ignores a single 76 -> 0 -> 77 reading without changing the last confirmed weekly window", async () => {
    codex.configureCodexDiscordAlerts({ codexDiscordAlerts: { enabled: true, webhookUrl: HOOK } });
    const old = at(5 * DAY);
    await readCodex(primary(76, old));
    expect(await readCodex(primary(0, at(7 * DAY)))).toEqual([]);
    expect(codex.getCodexBaseline()[id].session).toMatchObject({ used: 76, resetAt: old });
    vi.setSystemTime(NOW + 74 * 1000);
    expect(await readCodex(primary(77, old))).toEqual([]);
    expect(codex.getCodexBaseline()[id].session).toMatchObject({ used: 77, resetAt: old });
    expect(await stored()).toEqual([]);
    await codex.flushCodexAlerts();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("confirms a delayed weekly reset despite an intervening reading from the old window", async () => {
    codex.configureCodexDiscordAlerts({ codexDiscordAlerts: { enabled: true, webhookUrl: HOOK } });
    const old = at(5 * DAY);
    const renewed = at(7 * DAY);
    await readCodex(primary(76, old));
    await readCodex(primary(0, renewed));
    vi.setSystemTime(NOW + 74 * 1000);
    expect(await readCodex(primary(77, old))).toEqual([]);
    vi.setSystemTime(NOW + 4 * minute);
    const events = await readCodex(primary(2, renewed));
    expect(types(events)).toEqual(["weekly_reset_early"]);
    expect(events[0].notify.windowLabel).toBe("Weekly");
    expect(events[0].detail).toMatchObject({ oldResetAt: old, newResetAt: renewed, usedAfter: 2 });
    vi.setSystemTime(NOW + 5 * minute);
    await readCodex(primary(3, renewed));
    vi.setSystemTime(NOW + 6 * minute);
    const stale = primary(77, old);
    expect(await readCodex(stale)).toEqual([]);
    expect(codex.getCodexBaseline()[id].session).toMatchObject({ used: 3, resetAt: renewed });
    const usage = codex.codexUsageForDisplay(id, { quotas: stale });
    expect(usage.quotas.session).toMatchObject({ resetAt: renewed, used: 3, remaining: 97 });
    expect(stale.session.used).toBe(77);
    await readCodex(primary(4, renewed));
    await codex.flushCodexAlerts();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await stored()).toHaveLength(1);
  });

  it("confirms a week-long primary window once and labels the notification Weekly", async () => {
    codex.configureCodexDiscordAlerts({ codexDiscordAlerts: { enabled: true, webhookUrl: HOOK } });
    await readCodex(primary(76, at(5 * DAY)));
    const reset = primary(0, at(7 * DAY));
    expect(await readCodex(reset)).toEqual([]);
    expect(await readCodex(reset)).toEqual([]);
    await codex.flushCodexAlerts();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.setSystemTime(NOW + 10 * minute);
    const events = await readCodex(primary(1, at(7 * DAY + 1000)));
    expect(types(events)).toEqual(["weekly_reset_early"]);
    expect(events[0].notify).toMatchObject({ windowLabel: "Weekly", summaryLine: "Cody: Weekly 76% → 1%" });
    expect(await readCodex(primary(2, at(7 * DAY + 1000)))).toEqual([]);
    expect(await stored()).toHaveLength(1);
    await codex.flushCodexAlerts();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.embeds[0].title).toBe("Codex Weekly-Reset");
  });

  it("confirms each window independently and keeps other events immediate", async () => {
    const quota = (used, resetAt) => ({ used, resetAt, windowSeconds: 5 * HOUR / 1000 });
    await readCodex({ session: quota(80, at(2 * HOUR)), weekly: { used: 99, resetAt: at(DAY) } });
    expect(types(await readCodex({ session: quota(0, at(5 * HOUR)), weekly: { used: 100, resetAt: at(DAY) } }))).toEqual(["weekly_limit_reached"]);
    vi.setSystemTime(NOW + minute);
    const events = await readCodex({ session: quota(0, at(5 * HOUR + minute)), weekly: { used: 100, resetAt: at(DAY) } });
    expect(types(events)).toEqual(["session_reset_early"]);
    expect(events[0].notify.windowLabel).toBe("Session");
  });

  it("does not mix connections, unrelated new deadlines or stale observations", async () => {
    const original = id;
    await readCodex(primary(76, at(4 * DAY)));
    await readCodex(primary(0, at(6 * DAY)));
    vi.setSystemTime(NOW + minute);
    id = `acc-${++counter}`;
    await readCodex(primary(76, at(4 * DAY)));
    expect(await readCodex(primary(0, at(6 * DAY)))).toEqual([]);
    id = original;
    expect(await readCodex(primary(0, at(7 * DAY)))).toEqual([]);
    vi.setSystemTime(NOW + HOUR);
    expect(await readCodex(primary(0, at(7 * DAY)))).toEqual([]);
    expect(await stored()).toEqual([]);
  });

  it("does not announce a weekly primary window using the more sensitive session rules", async () => {
    await readCodex(primary(10, at(4 * DAY)));
    await readCodex(primary(0, at(4 * DAY + 5 * minute)));
    vi.setSystemTime(NOW + minute);
    expect(await readCodex(primary(0, at(4 * DAY + 5 * minute)))).toEqual([]);
    expect(await stored()).toEqual([]);
  });
});

describe("Codex long windows under the session key", () => {
  it("treats a prolite window as weekly until its deadline", async () => {
    await readCodex({ session: { used: 70, resetAt: at(2 * DAY) } });
    vi.setSystemTime(NOW + 2 * DAY - HOUR);
    expect(await readCodex({ session: { used: 100, resetAt: at(2 * DAY) } })).toHaveLength(1);
    expect(codex.getCodexBaseline()[id].session.long).toBe(true);
    vi.setSystemTime(NOW + 2 * DAY + HOUR);
    const events = await readCodex({ session: { used: 0, resetAt: at(9 * DAY) } });
    expect(types(events)).toEqual(["weekly_reset"]);
  });

  it("uses the reported window length", async () => {
    await readCodex({ session: { used: 70, resetAt: at(HOUR), windowSeconds: 604800 } });
    vi.setSystemTime(NOW + 2 * HOUR);
    const events = await readCodex({ session: { used: 0, resetAt: at(7 * DAY), windowSeconds: 604800 } });
    expect(types(events)).toEqual(["weekly_reset"]);
  });
});

describe("response headers", () => {
  it("adds no drop from a rounded or late header reading", async () => {
    mocks.connections.push({ id, provider: "claude", name: "Ada" });
    await readClaude(claudeUsage(80, at(3 * DAY + 248), [{ id: "g1", resetsLeft: 1 }]));
    const header = (utilization, offset) => ({ weekly: { utilization, resetsAtMs: NOW + offset } });
    expect(await claude.observeClaudeHeaders(id, header(80.4, 3 * DAY))).toEqual([]);
    expect(await claude.observeClaudeHeaders(id, header(0, -4 * DAY))).toEqual([]);
    expect(claude.getClaudeBaseline()[id]).toMatchObject({ weeklyUsed: 80.4, grants: { g1: 1 } });
  });
});

describe("redeemed token seen in headers first", () => {
  it("waits for a full read instead of calling it an early reset", async () => {
    mocks.connections.push({ id, provider: "claude", name: "Ada" });
    await readClaude(claudeUsage(80, at(3 * DAY), [{ id: "g1", resetsLeft: 1 }]));
    expect(await claude.observeClaudeHeaders(id, { weekly: { utilization: 0, resetsAtMs: NOW + 7 * DAY } })).toEqual([]);
    expect(claude.getClaudeReadAt(id)).toBe(0);
    expect(types(await readClaude(claudeUsage(0, at(7 * DAY), [{ id: "g1", resetsLeft: 0 }])))).toEqual(["reset_token_used"]);
  });
});

describe("dedupe", () => {
  it("lets only one of two processes on one database announce", async () => {
    vi.resetModules();
    delete global._dbAdapter;
    const other = await import("../../src/lib/db/repos/eventsRepo.js");
    const event = {
      timestamp: at(0), type: "weekly_reset", provider: "claude", connectionId: id, accountName: "Ada",
      title: "Weekly limit reset", detail: {}, dedupe: { key: `k:${id}:5`, near: [`k:${id}:4`, `k:${id}:6`] },
    };
    const results = await Promise.all([repo.insertEvent(event), other.insertEvent(event)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await other.insertEvent({ ...event, dedupe: { key: `k:${id}:6`, near: [`k:${id}:5`] } })).toBe(false);
  });

  it("prunes events older than the retention", async () => {
    const event = {
      timestamp: at(-200 * DAY), type: "weekly_reset", provider: "claude", connectionId: id, accountName: "Ada",
      title: "Weekly limit reset", dedupe: { key: `old:${id}` },
    };
    await repo.insertEvent(event);
    await repo.pruneEvents(NOW);
    expect(await stored()).toEqual([]);
  });
});

describe("Discord delivery", () => {
  const webhooks = [{ id: "a", name: "A", url: HOOK }, { id: "b", name: "B", url: HOOK_B }];
  const week = at(3 * DAY);

  it("records without sending while alerts are off", async () => {
    claude.configureClaudeDiscordAlerts({ claudeDiscordAlerts: { enabled: false, webhooks } });
    await readClaude(claudeUsage(80, week));
    expect(await readClaude(claudeUsage(0, at(10 * DAY)))).toHaveLength(1);
    await claude.flushClaudeAlerts();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends early resets to every webhook despite a failing one, and never regular ones", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async (url) => {
      if (url === HOOK) throw new Error(`getaddrinfo failed for ${url}`);
      return ok();
    });
    claude.configureClaudeDiscordAlerts({ claudeDiscordAlerts: { enabled: true, webhooks } });
    await readClaude(claudeUsage(80, week));
    await readClaude(claudeUsage(0, at(10 * DAY)));
    await claude.flushClaudeAlerts();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([HOOK, HOOK_B]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");

    fetchMock.mockClear();
    id = `acc-${++counter}`;
    await readClaude(claudeUsage(80, at(-HOUR)));
    await readClaude(claudeUsage(0, at(7 * DAY)));
    await claude.flushClaudeAlerts();
    expect(fetchMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("uses the Claude list for Codex and honours retry_after once", async () => {
    fetchMock.mockResolvedValueOnce({ status: 429, json: async () => ({ retry_after: 0 }) });
    codex.configureCodexDiscordAlerts({
      codexDiscordAlerts: { enabled: true, webhooks: [] },
      claudeDiscordAlerts: { webhookUrl: HOOK },
    });
    await readCodex({ weekly: { used: 80, resetAt: week } });
    await readCodex({ weekly: { used: 0, resetAt: at(10 * DAY) } });
    vi.setSystemTime(NOW + 60 * 1000);
    await readCodex({ weekly: { used: 0, resetAt: at(10 * DAY) } });
    await codex.flushCodexAlerts();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([HOOK, HOOK]);
  });
});

describe("webhook settings", () => {
  const legacy = { enabled: true, webhookUrl: HOOK, roleIds: "", content: "x" };

  it("reads a single URL as one webhook and keeps writing it", () => {
    const config = model.sanitizeDiscordAlertSettings(legacy, { defaultContent: "x" });
    expect(config.webhooks).toEqual([{ id: "default", name: "Webhook 1", url: HOOK }]);
    expect(config.webhookUrl).toBe(HOOK);
  });

  it("rejects duplicates, too many entries and URLs in messages", () => {
    const save = (webhooks) => () => model.sanitizeDiscordAlertSettings({ webhooks }, { defaultContent: "x" });
    expect(save([{ url: HOOK }, { url: `${HOOK.replace("discord.com", "discordapp.com")}/` }])).toThrow(/already/);
    expect(save(Array.from({ length: 11 }, (_, i) => ({ url: `${HOOK}${i}` })))).toThrow(/At most 10/);
    expect(save([{ name: "A", url: "https://evil.example/secret" }])).toThrow(/^((?!secret).)*$/);
  });

  it("masks every URL and restores unchanged entries by id on save", async () => {
    const { GET, PATCH } = await import("../../src/app/api/settings/route.js");
    mocks.settings = { claudeDiscordAlerts: legacy };
    const shown = await (await GET()).json();
    expect(JSON.stringify(shown)).not.toContain("secret");
    const [first] = shown.claudeDiscordAlerts.webhooks;
    const response = await PATCH({
      json: async () => ({
        claudeDiscordAlerts: { ...shown.claudeDiscordAlerts, webhooks: [{ id: "new", name: "Team", url: HOOK_C }, first] },
      }),
    });
    expect(JSON.stringify(await response.json())).not.toContain("secret");
    expect(mocks.settings.claudeDiscordAlerts.webhooks.map((hook) => hook.url)).toEqual([HOOK_C, HOOK]);
    expect(mocks.settings.claudeDiscordAlerts.webhookUrl).toBe(HOOK_C);
    const unknown = await PATCH({
      json: async () => ({ claudeDiscordAlerts: { webhooks: [{ id: "gone", url: first.url }] } }),
    });
    expect(unknown.status).toBe(400);
  });

  it("tests one or all webhooks and answers per webhook", async () => {
    const { POST } = await import("../../src/app/api/settings/claude-discord-test/route.js");
    mocks.settings = {
      claudeDiscordAlerts: { webhooks: [{ id: "a", name: "A", url: HOOK }, { id: "b", name: "B", url: HOOK_B }] },
    };
    const db = await import("../../src/lib/db/index.js");
    await db.updateSettings(mocks.settings);
    fetchMock.mockImplementation(async (url) => (url === HOOK ? { status: 404 } : ok()));
    const all = await (await POST({ json: async () => ({}) })).json();
    expect(all.data.results).toEqual([
      { id: "a", name: "A", ok: false, message: "Discord webhook returned 404" },
      { id: "b", name: "B", ok: true, message: "Test message sent" },
    ]);
    const one = await (await POST({ json: async () => ({ webhookId: "b" }) })).json();
    expect(one.data.results.map((result) => result.id)).toEqual(["b"]);
    const unsaved = await (await POST({ json: async () => ({ url: HOOK_C }) })).json();
    expect(unsaved.success).toBe(true);
    expect(JSON.stringify([all, one, unsaved])).not.toContain("secret");
  });
});

describe("Claude usage reader", () => {
  it("reads only stale accounts or right after a deadline", () => {
    expect(reader.claudeReadDue({ readAt: NOW - HOUR }, NOW)).toBe("stale");
    expect(reader.claudeReadDue({ readAt: NOW - 60000, weeklyResetAt: at(DAY) }, NOW)).toBe(null);
    expect(reader.claudeReadDue({ readAt: NOW - 10 * 60000, weeklyResetAt: at(-3 * 60000) }, NOW)).toBe("deadline");
    expect(reader.claudeReadDue({ readAt: NOW - 60000, fullReadAt: NOW - 6 * HOUR }, NOW)).toBe("tokens");
    expect(reader.claudeReadDue({ readAt: 0, failure: { retryAt: NOW + 1 } }, NOW)).toBe(null);
  });

  it("backs off when a read brings no data", async () => {
    mocks.connections.push({ id, provider: "claude", authType: "oauth", accessToken: "t" });
    mocks.usage.mockResolvedValue({ message: "rate limited" });
    await reader.runClaudeUsageReader();
    await reader.runClaudeUsageReader();
    expect(mocks.usage).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/events", () => {
  const get = async (query = "") => {
    const { GET } = await import("../../src/app/api/events/route.js");
    return GET({ url: `http://localhost/api/events${query}` });
  };

  it("answers 403 without an admin session", async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    expect((await get()).status).toBe(403);
  });

  it("filters, paginates and lists accounts without upstream reads", async () => {
    mocks.requireAdmin.mockResolvedValue({ role: "admin" });
    mocks.usage.mockClear();
    mocks.connections.push({ id, provider: "claude", authType: "oauth", name: "Ada" });
    await readClaude(claudeUsage(90, at(DAY)));
    await readClaude(claudeUsage(100, at(DAY)));
    const body = await (await get(`?type=limits&connectionId=${id}&pageSize=1`)).json();
    expect(body.data.items.map((item) => item.type)).toEqual(["weekly_limit_reached"]);
    expect(body.data.pagination).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(body.data.recordingSince).toBeTruthy();
    expect(body.data.accounts.find((account) => account.connectionId === id)).toMatchObject({ weeklyUsed: 100, weeklyResetAt: at(DAY) });
    expect((await get("?type=nope")).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.usage).not.toHaveBeenCalled();
  });
});
