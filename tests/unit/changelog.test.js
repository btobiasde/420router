import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseChangelog } from "../../src/lib/changelog.js";
import { bugReportUrl, browserLabel, displayVersion, featureRequestUrl, pagePath } from "../../src/shared/utils/bugReport.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const changelogText = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf-8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));

describe("parseChangelog with the real file", () => {
  const entries = parseChangelog(changelogText);

  it("every entry has a version and sections with items", () => {
    expect(entries.length).toBeGreaterThan(20);
    for (const entry of entries) {
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/);
      expect(entry.sections.length).toBeGreaterThan(0);
      for (const section of entry.sections) {
        expect(section.title.length).toBeGreaterThan(0);
        expect(section.items.length).toBeGreaterThan(0);
        for (const item of section.items) expect(item.text.length).toBeGreaterThan(0);
      }
    }
  });

  it("starts with the package version and lists 1.x releases in descending order", () => {
    expect(entries[0].version).toBe(pkg.version);
    const ones = entries.filter((entry) => !entry.version.startsWith("0."));
    const keys = ones.map((entry) => entry.version.split("-")[0].split(".").map(Number));
    for (let i = 1; i < keys.length; i++) {
      const prev = keys[i - 1];
      const cur = keys[i];
      const higher = prev[0] > cur[0]
        || (prev[0] === cur[0] && prev[1] > cur[1])
        || (prev[0] === cur[0] && prev[1] === cur[1] && prev[2] >= cur[2]);
      expect(higher, `${ones[i - 1].version} before ${ones[i].version}`).toBe(true);
    }
  });

  it("reads dates and plain text", () => {
    expect(entries[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const item of entries.flatMap((entry) => entry.sections.flatMap((section) => section.items))) expect(item.text).not.toMatch(/\*\*|`/);
  });
});

describe("parseChangelog with broken input", () => {
  it("does not throw on empty or non-string input", () => {
    for (const input of [null, undefined, 42, {}, "", "   "]) {
      expect(parseChangelog(input)).toEqual([]);
    }
  });

  it("returns nothing for text without version headings", () => {
    expect(parseChangelog("# Changelog\n\n## Added\n- Something\n")).toEqual([]);
  });

  it("tolerates missing section, empty section and junk lines", () => {
    const text = [
      "# v2.0.0 (2027-01-01)",
      "- **Loose point**: without a section.",
      "random line",
      "## Features",
      "## Fixes",
      "- **Links**: see [guide](https://example.com/a) and `code`.",
      "  continued on the next line",
      "-",
      "* plain line",
    ].join("\n");
    const [entry] = parseChangelog(text);
    expect(entry.version).toBe("2.0.0");
    expect(entry.date).toBe("2027-01-01");
    expect(entry.sections.map((section) => section.title)).toEqual(["Features", "Fixes"]);
    expect(entry.sections[0].items).toEqual([]);
    expect(entry.sections[1].items[0]).toEqual({ name: "Links", text: "see guide and code. continued on the next line" });
    expect(entry.sections[1].items[1]).toEqual({ name: null, text: "plain line" });
  });

  it("joins multi-line points and handles headings without a date", () => {
    const text = "## v1.2.3\n\n### Added\n- First line\n  second line\n\n  third line\n- next\n";
    const [entry] = parseChangelog(text);
    expect(entry).toEqual({
      version: "1.2.3",
      date: null,
      sections: [{ title: "Added", items: [{ name: null, text: "First line second line third line" }, { name: null, text: "next" }] }],
    });
  });
});

describe("displayVersion", () => {
  it("adds exactly one v", () => {
    expect(displayVersion("1.25.0-rc")).toBe("v1.25.0-rc");
    expect(displayVersion("v1.25.0-rc")).toBe("v1.25.0-rc");
    expect(displayVersion("vv1.25.0-rc")).toBe("v1.25.0-rc");
    expect(displayVersion(" 1.0.6-rc ")).toBe("v1.0.6-rc");
    expect(displayVersion("")).toBe("");
    expect(displayVersion(null)).toBe("");
  });
});

describe("bugReportUrl", () => {
  it("only carries template, version, browser and the clean page path", () => {
    const url = bugReportUrl({
      version: "v1.25.0-rc",
      page: "/dashboard/limits?provider=claude#top",
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    });
    expect(url.startsWith("https://github.com/btobiasde/420router/issues/new?")).toBe(true);
    const parsed = new URL(url);
    expect(parsed.searchParams.get("template")).toBe("bug_report.yml");
    expect(parsed.searchParams.get("version")).toBe("v1.25.0-rc");
    expect(parsed.searchParams.get("browser")).toBe("Chrome 140 on Windows");
    expect(parsed.searchParams.get("page")).toBe("/dashboard/limits");
    expect([...parsed.searchParams.keys()].sort()).toEqual(["body", "browser", "page", "template", "title", "version"]);
    expect(parsed.searchParams.get("body")).toContain("**Version:** v1.25.0-rc");
    expect(url).not.toContain("provider=");
    expect(url).not.toContain("#");
  });

  it("drops query strings, IDs and unknown details", () => {
    const url = bugReportUrl({
      version: "1.24.0-rc",
      page: "/dashboard/providers/3f2a9c1e-1111-2222-3333-444455556666/connections?apiKey=sk-secret",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15",
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("page")).toBe("/dashboard/providers/:id/connections");
    expect(parsed.searchParams.get("browser")).toBe("Safari 19 on macOS");
    expect(parsed.searchParams.get("version")).toBe("v1.24.0-rc");
    expect(url).not.toMatch(/sk-secret|apiKey|UUID/);
  });

  it("works without any optional field", () => {
    const url = bugReportUrl();
    expect([...new URL(url).searchParams.keys()]).toEqual(["template", "title", "body"]);
  });

  it("reduces browser user agents to a rough name and platform", () => {
    expect(browserLabel("Mozilla/5.0 (X11; Linux x86_64; rv:141.0) Gecko/20100101 Firefox/141.0")).toBe("Firefox 141 on Linux");
    expect(browserLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/140.0.0.0 Chrome/140.0.0.0 Safari/537.36")).toBe("Edge 140 on Windows");
    expect(browserLabel("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36")).toBe("Chrome 140 on Android");
    expect(browserLabel("")).toBe("");
    expect(browserLabel("curl/8.5.0")).toBe("");
  });

  it("keeps unknown page values harmless", () => {
    expect(pagePath("")).toBe("");
    expect(pagePath("dashboard/123")).toBe("");
    expect(pagePath("/dashboard/123")).toBe("/dashboard/:id");
    expect(pagePath("/dashboard/providers/openai-compatible-chat-3f2a9c1e-1111-2222-3333-444455556666")).toBe("/dashboard/providers/:id");
    expect(pagePath("https://router.example.internal/dashboard?x=1")).toBe("");
    expect(pagePath("//evil.example/dashboard")).toBe("");
    expect(featureRequestUrl()).toBe("https://github.com/btobiasde/420router/issues/new?template=feature_request.yml");
  });
});
