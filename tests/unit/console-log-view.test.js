import { describe, expect, it } from "vitest";
import {
  FOLLOW_THRESHOLD_PX,
  SOURCE_ALL,
  anchorCorrectionPx,
  anchorOffset,
  backoffDelay,
  countByLevel,
  droppedCount,
  extractSources,
  filterEntries,
  formatCount,
  isJsonLike,
  isNearBottom,
  mergeLogLines,
  parseLogLine,
  parseLogLines,
  prettyJson,
  sanitizeLogText,
  splitHighlight,
  stripEmoji,
  toDownloadText,
} from "../../src/lib/consoleLogView.js";

describe("console log parsing", () => {
  it("extracts an ISO timestamp and keeps the rest", () => {
    const entry = parseLogLine("2026-12-20T00:01:02.334Z [DB] applied #3");
    expect(entry.timestamp).toBe("2026-12-20T00:01:02.334Z");
    expect(entry.source).toBe("DB");
    expect(entry.message).toBe("applied #3");
  });

  it("extracts a time-only timestamp", () => {
    const entry = parseLogLine("12:04:55.120 [mimo-login] proxy failed");
    expect(entry.timestamp).toBe("12:04:55.120");
    expect(entry.source).toBe("mimo-login");
    expect(entry.message).toBe("proxy failed");
  });

  it("nests consecutive bracket prefixes into one source", () => {
    const entry = parseLogLine("[DB][migrate] applied #4");
    expect(entry.source).toBe("DB/migrate");
    expect(entry.message).toBe("applied #4");
  });

  it("ignores numeric bracket tokens as source", () => {
    const entry = parseLogLine("[204] no content");
    expect(entry.source).toBeNull();
    expect(entry.message).toBe("[204] no content");
  });

  it("does not treat a bracket in the middle of a message as source", () => {
    const entry = parseLogLine("foo [bar] after text");
    expect(entry.source).toBeNull();
  });

  it("maps level tokens to the four UI levels", () => {
    expect(parseLogLine("[ERROR] boom").level).toBe("error");
    expect(parseLogLine("WARN slow").level).toBe("warn");
    expect(parseLogLine("DEBUG cache hit").level).toBe("debug");
    expect(parseLogLine("plain line").level).toBe("info");
    expect(parseLogLine("TypeError: x is undefined").level).toBe("info");
  });

  it("treats a leading Error: as error level", () => {
    expect(parseLogLine("Error: connect ECONNREFUSED").level).toBe("error");
    expect(parseLogLine("Uncaught exception at boot").level).toBe("error");
  });

  it("removes the level token from the message", () => {
    expect(parseLogLine("[2026-12-20T00:01:02Z] ERROR boom").message).toBe("boom");
  });

  it("assigns a running id", () => {
    const entries = parseLogLines(["a", "b", "c"]);
    expect(entries.map((entry) => entry.id)).toEqual([0, 1, 2]);
  });

  it("collects sorted unique sources", () => {
    const entries = parseLogLines(["[DB] a", "[access] b", "[DB] c", "plain"]);
    expect(extractSources(entries)).toEqual(["access", "DB"]);
  });

  it("counts entries per level", () => {
    const counts = countByLevel(parseLogLines(["[ERROR] a", "WARN b", "plain", "DEBUG c", "Error: d"]));
    expect(counts).toEqual({ all: 5, info: 1, warn: 1, error: 2, debug: 1 });
  });
});

describe("emoji stripping", () => {
  it("removes pictographic emoji", () => {
    expect(stripEmoji("done 🚀 deploy 🔥")).toBe("done  deploy ");
  });

  it("removes variation selectors and zero-width joiners", () => {
    expect(stripEmoji("heart ❤️ red")).toBe("heart  red");
    expect(stripEmoji("family 👨‍👩‍👧 here")).toBe("family  here");
  });

  it("collapses keycap sequences to their base character", () => {
    expect(stripEmoji("step 1️⃣ now")).toBe("step 1 now");
  });

  it("removes regional indicator flags and skin tone modifiers", () => {
    expect(stripEmoji("flag 🇩🇪 test")).toBe("flag  test");
    expect(stripEmoji("skin 👍🏽 nice")).toBe("skin  nice");
  });

  it("keeps plain ASCII, arrows and box drawing characters", () => {
    const text = "plain -> text ┌─┐ ok";
    expect(stripEmoji(text)).toBe(text);
  });

  it("strips ANSI and emoji together", () => {
    expect(sanitizeLogText("\u001b[31mred\u001b[0m ✅")).toBe("red ");
  });
});

describe("filtering and search", () => {
  const entries = parseLogLines([
    "2026-12-20T00:01:02Z [DB] applied #3",
    "2026-12-20T00:01:03Z [DB] slow query",
    "2026-12-20T00:01:04Z [access] denied",
    "WARN cache miss",
    "[ERROR] boom",
  ]);

  it("filters by level", () => {
    expect(filterEntries(entries, { level: "warn" }).map((entry) => entry.raw)).toEqual(["WARN cache miss"]);
    expect(filterEntries(entries, { level: "error" })).toHaveLength(1);
  });

  it("filters by source", () => {
    expect(filterEntries(entries, { source: "DB" })).toHaveLength(2);
    expect(filterEntries(entries, { source: SOURCE_ALL })).toHaveLength(5);
  });

  it("searches case-insensitively across the raw line", () => {
    expect(filterEntries(entries, { query: "SLOW" })).toHaveLength(1);
    expect(filterEntries(entries, { query: "  db  " })).toHaveLength(2);
  });

  it("combines level, source and query", () => {
    expect(filterEntries(entries, { level: "info", source: "DB", query: "applied" })).toHaveLength(1);
  });

  it("splits text into highlighted segments", () => {
    expect(splitHighlight("abcABCabc", "abc")).toEqual([
      { text: "abc", match: true },
      { text: "ABC", match: true },
      { text: "abc", match: true },
    ]);
    expect(splitHighlight("hello world", "o w")).toEqual([
      { text: "hell", match: false },
      { text: "o w", match: true },
      { text: "orld", match: false },
    ]);
  });

  it("returns the whole text when the query is empty", () => {
    expect(splitHighlight("hello", "")).toEqual([{ text: "hello", match: false }]);
  });
});

describe("follow and anchor correction", () => {
  it("detects the bottom within the threshold", () => {
    expect(FOLLOW_THRESHOLD_PX).toBe(24);
    expect(isNearBottom({ scrollTop: 900, scrollHeight: 1000, clientHeight: 100 })).toBe(true);
    expect(isNearBottom({ scrollTop: 880, scrollHeight: 1000, clientHeight: 100 })).toBe(true);
    expect(isNearBottom({ scrollTop: 800, scrollHeight: 1000, clientHeight: 100 })).toBe(false);
  });

  it("computes the index shift of an anchor after trimming", () => {
    const before = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
    const after = [{ id: 3 }, { id: 4 }];
    expect(anchorOffset(before, after, 3)).toBe(2);
    expect(anchorCorrectionPx(before, after, 3, 20)).toBe(40);
  });

  it("returns zero when the anchor is gone or unset", () => {
    expect(anchorOffset([{ id: 1 }], [{ id: 2 }], 1)).toBe(0);
    expect(anchorOffset([{ id: 1 }], [{ id: 1 }], null)).toBe(0);
  });

  it("keeps the visible window stable when appending and trimming", () => {
    const limit = 5;
    const before = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
    const next = mergeLogLines(before, [{ id: 6 }, { id: 7 }], limit);
    expect(next.map((entry) => entry.id)).toEqual([3, 4, 5, 6, 7]);
    expect(anchorCorrectionPx(before, next, 4, 20)).toBe(40);
  });

  it("reports how many lines the buffer dropped", () => {
    expect(droppedCount(5, 2, 5)).toBe(2);
    expect(droppedCount(3, 1, 5)).toBe(0);
  });

  it("returns the same array when nothing arrives", () => {
    const before = [{ id: 1 }];
    expect(mergeLogLines(before, [], 10)).toBe(before);
  });
});

describe("formatters and small helpers", () => {
  it("formats counts with grouping", () => {
    expect(formatCount(5000)).toBe("5,000");
  });

  it("joins raw lines for download", () => {
    expect(toDownloadText([{ raw: "a" }, { raw: "b" }])).toBe("a\nb");
  });

  it("grows the backoff exponentially and caps it", () => {
    expect(backoffDelay(0)).toBe(1000);
    expect(backoffDelay(3)).toBe(8000);
    expect(backoffDelay(99)).toBe(30000);
  });

  it("detects JSON-like messages", () => {
    expect(isJsonLike('{"a":1}')).toBe(true);
    expect(isJsonLike("[1,2]")).toBe(true);
    expect(isJsonLike("plain")).toBe(false);
    expect(isJsonLike("{broken")).toBe(false);
  });

  it("pretty prints JSON and falls back to the raw text", () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson("plain")).toBe("plain");
  });
});
