import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MAX_RESULTS,
  buildActions,
  buildCliToolEntries,
  buildDynamicEntries,
  buildNavPageEntries,
  buildPageEntries,
  buildSettingsEntries,
  buildTabEntries,
  dedupeEntries,
  normalizeText,
  queryTokens,
  searchEntries,
} from "../../src/shared/utils/paletteSearch.js";
import { getNavItems, NAV_PAGES } from "../../src/shared/constants/navigation.js";
import { SETTINGS_INDEX } from "../../src/shared/constants/settingsIndex.js";
import { CLI_TOOLS } from "../../src/shared/constants/cliTools.js";
import { AI_PROVIDERS } from "../../src/shared/constants/providers.js";

const entry = (title, keywords = [], subtitle = "") => ({ id: title, title, subtitle, keywords: keywords.join(" "), run: { type: "href", href: "/x" } });

describe("paletteSearch normalization", () => {
  it("folds umlauts and accents", () => {
    expect(normalizeText("Übersicht")).toBe("ubersicht");
    expect(normalizeText("Sicherung & Größe")).toBe("sicherung & grosse");
    expect(normalizeText("Ärger")).toBe("arger");
    expect(normalizeText("Café")).toBe("cafe");
  });

  it("matches German umlaut queries against ASCII keywords and the other way round", () => {
    const entries = [
      entry("Database backup", ["sicherung", "backup", "wiederherstellen"]),
      entry("Settings", ["einstellungen", "übersicht"]),
    ];
    expect(searchEntries(entries, "sicherüng").map((e) => e.title)).toContain("Database backup");
    expect(searchEntries(entries, "uebersicht").map((e) => e.title)).toContain("Settings");
    expect(searchEntries(entries, "übersicht").map((e) => e.title)).toContain("Settings");
    expect(searchEntries(entries, "große").length).toBe(0);
  });

  it("ignores case and special characters", () => {
    const entries = [entry("API keys", ["api", "keys"])];
    expect(searchEntries(entries, "API-KEYS!").length).toBe(1);
    expect(searchEntries(entries, "  ??? ").length).toBe(1);
    expect(queryTokens("  ??? ")).toEqual([]);
  });
});

describe("paletteSearch ranking", () => {
  it("finds multi-word queries in any order across title, subtitle and keywords", () => {
    const entries = [
      entry("Providers", ["accounts", "connections"]),
      entry("Limits", ["quota", "remaining"]),
    ];
    expect(searchEntries(entries, "limits remaining").map((e) => e.title)).toEqual(["Limits"]);
    expect(searchEntries(entries, "remaining limits").map((e) => e.title)).toEqual(["Limits"]);
    expect(searchEntries(entries, "accounts providers").map((e) => e.title)).toEqual(["Providers"]);
  });

  it("prefers word starts over matches in the middle", () => {
    const entries = [entry("Approval"), entry("Proxies")];
    const result = searchEntries(entries, "pro");
    expect(result[0].title).toBe("Proxies");
  });

  it("lets an exact title win", () => {
    const entries = [entry("Limits overview"), entry("Limits"), entry("API limits")];
    expect(searchEntries(entries, "limits")[0].title).toBe("Limits");
  });

  it("allows one typo from five characters on", () => {
    const entries = [entry("Providers", ["accounts"]), entry("Settings")];
    expect(searchEntries(entries, "providres").map((e) => e.title)).toContain("Providers");
    expect(searchEntries(entries, "setings").map((e) => e.title)).toContain("Settings");
    expect(searchEntries(entries, "settingsxyz").length).toBe(0);
  });

  it("keeps a stable order and caps at 40", () => {
    const entries = Array.from({ length: 60 }, (_, i) => entry(`Item ${String(i).padStart(2, "0")}`, ["item"]));
    const first = searchEntries(entries, "item");
    const second = searchEntries(entries, "item");
    expect(first.length).toBe(MAX_RESULTS);
    expect(first.map((e) => e.id)).toEqual(second.map((e) => e.id));
    expect(first[0].id).toBe("Item 00");
  });

  it("returns the list unchanged for an empty query", () => {
    const entries = [entry("B"), entry("A")];
    expect(searchEntries(entries, "").map((e) => e.title)).toEqual(["B", "A"]);
    expect(searchEntries(entries, "   ").length).toBe(2);
  });
});

describe("paletteSearch sources", () => {
  const actions = buildActions({ role: "admin", bugUrl: "https://github.com/btobiasde/420router/issues/new?x=1", repoUrl: "https://github.com/btobiasde/420router" });

  it("builds every static source for admin", () => {
    const entries = dedupeEntries([
      ...actions,
      ...buildPageEntries("admin", {}),
      ...buildNavPageEntries("admin", {}),
      ...buildTabEntries("admin"),
      ...buildSettingsEntries("admin"),
      ...buildCliToolEntries("admin"),
    ]);
    const titles = entries.map((e) => e.title);
    expect(titles).toContain("Overview");
    expect(titles).toContain("PXPIPE");
    expect(titles).toContain("Usage: Errors");
    expect(titles).toContain("Model rules");
    expect(titles).toContain("Images and audio");
    expect(titles).toContain("Text to speech");
    expect(titles).toContain("Claude Code");
    expect(titles).toContain("Password");
    expect(titles).toContain("Report a bug");
    expect(titles).toContain("What's new");
    expect(titles).toContain("Open GitHub");
    expect(titles).toContain("Create API key");
    expect(titles).toContain("Add provider");
    expect(titles).toContain("Create combo");
    expect(titles).toContain("Toggle theme");
    expect(titles).toContain("Log out");
    const settings = entries.filter((e) => e.group === "Settings");
    const settingsHrefs = new Set(settings.map((e) => e.run.href));
    for (const item of SETTINGS_INDEX) {
      const href = `/dashboard/profile?section=${item.section}#${item.id}`;
      expect(settingsHrefs.has(href) || entries.some((e) => e.action && e.run.href === href)).toBe(true);
    }
    expect(settings.every((e) => e.run.href.startsWith("/dashboard/profile?section=") && e.run.href.includes("#"))).toBe(true);
    expect(buildSettingsEntries("admin").length).toBe(SETTINGS_INDEX.length);
    const bug = entries.find((e) => e.id === "action:report-bug");
    expect(bug.run.type).toBe("external");
    expect(bug.run.url).toContain("github.com");
  });

  it("does not expose duplicate places", () => {
    const fullActions = buildActions({ role: "admin", bugUrl: "https://github.com/btobiasde/420router/issues/new", repoUrl: "https://github.com/btobiasde/420router" });
    const entries = dedupeEntries([
      ...fullActions,
      ...buildPageEntries("admin", {}),
      ...buildNavPageEntries("admin", {}),
      ...buildTabEntries("admin"),
      ...buildSettingsEntries("admin"),
      ...buildCliToolEntries("admin"),
    ]);
    const hrefs = entries.filter((e) => e.run.type === "href" && !e.action).map((e) => e.run.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    const ids = entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("limits what operator and user can open", () => {
    const operatorPages = buildPageEntries("operator", {}).map((e) => e.title);
    expect(operatorPages).toEqual(expect.arrayContaining(["Usage", "Combos", "Providers", "Limits", "My account"]));
    expect(operatorPages).not.toContain("Settings");
    expect(operatorPages).not.toContain("PXPIPE");
    expect(buildSettingsEntries("operator")).toEqual([]);
    expect(buildCliToolEntries("operator")).toEqual([]);
    expect(buildSettingsEntries("user")).toEqual([]);
    const userPages = buildPageEntries("user", {}).map((e) => e.title);
    expect(userPages).toEqual(["My account"]);
    const operatorActions = buildActions({ role: "operator", bugUrl: "https://example.test/bug", repoUrl: "" }).map((e) => e.title);
    expect(operatorActions).toEqual(["Add provider", "Toggle theme", "Report a bug", "Log out"]);
    const userActions = buildActions({ role: "user", bugUrl: "", repoUrl: "" }).map((e) => e.title);
    expect(userActions).toEqual(["Toggle theme", "Log out"]);
  });

  it("builds provider, limits, combo and key entries from network data", () => {
    const dynamic = buildDynamicEntries({
      role: "admin",
      providersData: { connections: [{ id: "c1", provider: "claude", name: "Work" }] },
      combosData: { combos: [{ id: "k1", name: "fast", models: ["cc/claude-opus-5", "cx/gpt-5.6-sol"] }] },
      nodesData: { nodes: [{ id: "openai-compatible-abc", name: "Local" }] },
      keysData: { keys: [{ id: "a1", name: "CI key", key: "sk-secret-value" }] },
    });
    const claude = dynamic.find((e) => e.id === "provider:c1");
    expect(claude.providerId).toBe("claude");
    expect(claude.run.href).toBe("/dashboard/providers/claude");
    expect(claude.title).toBe("Work");
    expect(dynamic.some((e) => e.id === "limits:claude" && e.run.href === "/dashboard/limits?provider=claude")).toBe(true);
    const open = Object.keys(AI_PROVIDERS).find((id) => id !== "claude" && !AI_PROVIDERS[id].hidden);
    expect(dynamic.find((e) => e.id === `catalog:${open}`).run.href).toBe(`/dashboard/providers/${encodeURIComponent(open)}`);
    expect(dynamic.some((e) => e.id === "catalog:claude")).toBe(false);
    const combo = dynamic.find((e) => e.id === "combo:k1");
    expect(combo.keywords).toContain("cc/claude-opus-5");
    expect(combo.run.href).toBe(`/dashboard/combos?q=${encodeURIComponent(combo.title)}`);
    const key = dynamic.find((e) => e.id === "apikey:a1");
    expect(key.title).toBe("CI key");
    expect(key.run.href).toBe("/dashboard/endpoint");
    expect(JSON.stringify(key)).not.toContain("sk-secret-value");
    const userKeys = buildDynamicEntries({ role: "user", keysData: { keys: [{ id: "a1", name: "Mine", key: "sk-secret-value" }] } });
    expect(userKeys.length).toBe(1);
    expect(userKeys[0].run.href).toBe("/dashboard/account");
    expect(buildDynamicEntries({ role: "operator", providersData: { connections: [] } }).length).toBe(Object.values(AI_PROVIDERS).filter((provider) => !provider.hidden).length);
  });
});

describe("paletteSearch keywords", () => {
  const entries = dedupeEntries([
    ...buildActions({ role: "admin", bugUrl: "https://github.com/btobiasde/420router/issues/new", repoUrl: "https://github.com/btobiasde/420router" }),
    ...buildPageEntries("admin", {}),
    ...buildNavPageEntries("admin", {}),
    ...buildTabEntries("admin"),
    ...buildSettingsEntries("admin"),
    ...buildCliToolEntries("admin"),
    ...buildDynamicEntries({
      role: "admin",
      providersData: { connections: [{ id: "c1", provider: "claude", name: "Work" }] },
      combosData: { combos: [] },
      nodesData: { nodes: [] },
      keysData: { keys: [] },
    }),
  ]);
  const words = ["version", "github", "bug", "backup", "sicherung", "passwort", "proxy", "theme", "webhook", "limits"];
  for (const word of words) {
    it(`finds an entry for "${word}"`, () => {
      const found = searchEntries(entries, word);
      expect(found.length).toBeGreaterThan(0);
    });
  }
});

const DASHBOARD_DIR = fileURLToPath(new URL("../../src/app/(dashboard)/dashboard", import.meta.url));

function collectPages(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectPages(full));
    else if (name === "page.js") out.push(full);
  }
  return out;
}

const REDIRECT_PAGES = {
  "media-providers/page.js": { redirect: true, reason: "redirect to /dashboard/media-providers/image" },
  "quota/page.js": { redirect: true, reason: "redirect to /dashboard/limits" },
  "mitm/page.js": { redirect: true, reason: "redirect to /dashboard/cli-tools" },
  "insights/page.js": { redirect: true, reason: "redirect to /dashboard/usage?tab=savings" },
  "overview/page.js": { redirect: false, reason: "renders the same Overview client as /dashboard" },
};

describe("dashboard pages reachable from the palette", () => {
  it("covers every static dashboard page via navigation, NAV_PAGES or an explained exception", () => {
    const entries = dedupeEntries([
      ...buildPageEntries("admin", { translator: true }),
      ...buildNavPageEntries("admin", { translator: true }),
      ...buildTabEntries("admin"),
      ...buildCliToolEntries("admin"),
    ]);
    const hrefs = entries.map((e) => e.run.href);
    const navHrefs = getNavItems("admin", { translator: true }).map((item) => item.href);
    const navPrefixes = NAV_PAGES.map((page) => page.prefix);
    const pages = collectPages(DASHBOARD_DIR);
    const missing = [];
    for (const file of pages) {
      const rel = relative(DASHBOARD_DIR, file).split(sep).join("/");
      if (rel.includes("[")) continue;
      if (REDIRECT_PAGES[rel]) {
        if (REDIRECT_PAGES[rel].redirect) expect(readFileSync(file, "utf8")).toContain("redirect(");
        continue;
      }
      const route = `/dashboard${rel === "page.js" ? "" : `/${rel.replace(/\/?page\.js$/, "")}`}`;
      const covered = navHrefs.includes(route) || navPrefixes.includes(route) || hrefs.some((href) => href === route || href.startsWith(`${route}?`));
      if (!covered) missing.push(route);
    }
    expect(missing).toEqual([]);
  });

  it("links every CLI tool detail page", () => {
    const hrefs = buildCliToolEntries("admin").map((e) => e.run.href);
    for (const key of Object.keys(CLI_TOOLS)) {
      expect(hrefs).toContain(`/dashboard/cli-tools/${encodeURIComponent(CLI_TOOLS[key].id || key)}`);
    }
  });
});
