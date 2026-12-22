import { describe, it, expect } from "vitest";
import {
  ALL,
  CUSTOM_INTERVAL,
  CUSTOM_MODEL,
  DEFAULT_MODEL,
  accountFilterOptions,
  draftFromTask,
  draftIntervalSec,
  draftToPayload,
  estimateUsage,
  intervalText,
  lineColors,
  selectedLines,
  seriesKey,
  startsNewSeries,
  taskStatus,
  toggleLine,
  validateDraft,
} from "@/app/(dashboard)/dashboard/probes/probeHelpers.js";

const limits = { minIntervalSec: 60, maxIntervalSec: 86400, minTokens: 16, maxTokens: 2000, minTimeoutSec: 5, maxTimeoutSec: 300, maxPromptLength: 100 };
const defaults = { prompt: "Count to ten", maxTokens: 128, intervalSec: 300, timeoutSec: 60 };
const task = { id: 7, name: "Speed", enabled: true, provider: "codex", connectionId: null, model: null, prompt: "Hi", maxTokens: 64, intervalSec: 5400, timeoutSec: 30 };

describe("interval text", () => {
  it("reads as words", () => {
    expect(intervalText(60)).toBe("every minute");
    expect(intervalText(900)).toBe("every 15 min");
    expect(intervalText(3600)).toBe("every hour");
    expect(intervalText(21600)).toBe("every 6 h");
    expect(intervalText(86400)).toBe("every day");
    expect(intervalText(90)).toBe("every 90 s");
    expect(intervalText(null)).toBe("-");
  });
});

describe("draft and payload", () => {
  it("uses defaults for a new task", () => {
    const draft = draftFromTask(null, defaults, "create");
    expect(draft).toMatchObject({ name: "", connectionId: ALL, modelChoice: DEFAULT_MODEL, intervalChoice: "300", maxTokens: "128" });
  });

  it("round trips an existing task with a custom interval", () => {
    const draft = draftFromTask(task, defaults, "edit");
    expect(draft.intervalChoice).toBe(CUSTOM_INTERVAL);
    expect(draft.customMinutes).toBe("90");
    expect(draftToPayload(draft)).toEqual({ name: "Speed", provider: "codex", connectionId: null, model: null, prompt: "Hi", maxTokens: 64, intervalSec: 5400, timeoutSec: 30 });
  });

  it("marks a duplicate and keeps a typed model", () => {
    const draft = draftFromTask(task, defaults, "duplicate");
    expect(draft.name).toBe("Speed copy");
    expect(draftToPayload({ ...draft, modelChoice: CUSTOM_MODEL, customModel: " x-1 ", connectionId: "c1" })).toMatchObject({ model: "x-1", connectionId: "c1" });
  });

  it("detects a new measurement series", () => {
    const draft = draftFromTask(task, defaults, "edit");
    expect(startsNewSeries(draft, task)).toBe(false);
    expect(startsNewSeries({ ...draft, name: "Other" }, task)).toBe(false);
    expect(startsNewSeries({ ...draft, prompt: "New" }, task)).toBe(true);
    expect(startsNewSeries({ ...draft, maxTokens: "65" }, task)).toBe(true);
    expect(startsNewSeries({ ...draft, modelChoice: "m" }, task)).toBe(true);
  });
});

describe("validation", () => {
  const valid = draftFromTask(task, defaults, "edit");

  it("accepts a valid draft", () => {
    expect(validateDraft(valid, limits)).toEqual({});
  });

  it("enforces required fields and limits", () => {
    const errors = validateDraft({ ...valid, name: " ", provider: "", prompt: "x".repeat(101), maxTokens: "1.5", timeoutSec: "301", customMinutes: "0.5", modelChoice: CUSTOM_MODEL }, limits);
    expect(Object.keys(errors).sort()).toEqual(["customModel", "interval", "maxTokens", "name", "prompt", "provider", "timeoutSec"]);
  });

  it("rejects an empty custom interval", () => {
    expect(draftIntervalSec({ ...valid, customMinutes: "" })).toBeNaN();
    expect(validateDraft({ ...valid, customMinutes: "" }, limits).interval).toBeTruthy();
  });
});

describe("estimate", () => {
  it("multiplies runs, accounts and tokens", () => {
    expect(estimateUsage({ intervalSec: 900, maxTokens: 100, accounts: 2, subscription: false })).toEqual({ runsPerDay: 96, accounts: 2, requestsPerDay: 192, tokensPerDay: 19200, warning: false });
  });

  it("warns above 200k tokens or for short intervals on a subscription", () => {
    expect(estimateUsage({ intervalSec: 60, maxTokens: 200, accounts: 1 }).warning).toBe(true);
    expect(estimateUsage({ intervalSec: 60, maxTokens: 16, accounts: 1, subscription: true }).warning).toBe(true);
    expect(estimateUsage({ intervalSec: 60, maxTokens: 16, accounts: 1, subscription: false }).warning).toBe(false);
    expect(estimateUsage({ intervalSec: NaN, maxTokens: 16, accounts: 1 })).toBeNull();
  });
});

describe("series keys and lines", () => {
  const keys = Array.from({ length: 8 }, (_, i) => seriesKey(i, "c"));

  it("separates the same connection across tasks", () => {
    expect(seriesKey(1, "c")).not.toBe(seriesKey(2, "c"));
    const rows = [{ taskId: 1, connectionId: "c", accountName: "A" }, { taskId: 2, connectionId: "c", accountName: "A" }];
    expect(accountFilterOptions(rows, ALL)).toHaveLength(2);
  });

  it("shows at most six lines", () => {
    const selected = selectedLines(keys, null);
    expect(selected).toHaveLength(6);
    const next = toggleLine(selected, keys[7]);
    expect(next).toHaveLength(6);
    expect(next).toContain(keys[7]);
    expect(next).not.toContain(keys[0]);
    expect(selectedLines(keys, [])).toEqual([]);
    expect(selectedLines(keys, ["gone"])).toEqual(keys.slice(0, 6));
  });

  it("gives visible lines distinct colours", () => {
    const visible = [0, 2, 3, 4, 6, 7].map((i) => keys[i]);
    expect(new Set(Object.values(lineColors(keys, visible))).size).toBe(6);
  });
});

describe("task status", () => {
  it("prefers running, then paused, then problem", () => {
    expect(taskStatus({ running: true, enabled: false }).label).toBe("Running");
    expect(taskStatus({ enabled: false, problem: "x" }).label).toBe("Paused");
    expect(taskStatus({ enabled: true, problem: "x" })).toMatchObject({ label: "Problem", detail: "x" });
    expect(taskStatus({ enabled: true }).label).toBe("Active");
  });
});
