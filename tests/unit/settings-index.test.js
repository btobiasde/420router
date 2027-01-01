import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { SETTINGS_INDEX } from "../../src/shared/constants/settingsIndex.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = join(__dirname, "../../src/app/(dashboard)/dashboard/profile");
const ABOUT_IDS = ["version", "whats-new", "report-bug", "github"];

function listFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? listFiles(full) : full.endsWith(".js") ? [full] : [];
  });
}

const files = listFiles(PROFILE_DIR);
const source = files.map((file) => readFileSync(file, "utf8")).join("\n");
const aboutSource = readFileSync(join(PROFILE_DIR, "AboutSection.js"), "utf8");
const pageSource = readFileSync(join(PROFILE_DIR, "page.js"), "utf8");

function sectionIds() {
  const navSource = readFileSync(join(PROFILE_DIR, "SettingsNav.js"), "utf8");
  const match = navSource.match(/SETTINGS_SECTIONS\s*=\s*\[([\s\S]*?)\];/);
  return [...match[1].matchAll(/id:\s*"([^"]+)"/g)].map((m) => m[1]);
}

describe("settings index", () => {
  it("keeps ids unique and lowercase with dashes", () => {
    const ids = SETTINGS_INDEX.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("uses existing settings sections", () => {
    const sections = sectionIds();
    expect(sections.length).toBeGreaterThan(0);
    for (const entry of SETTINGS_INDEX) expect(sections).toContain(entry.section);
  });

  it("has a matching id in the source for every entry", () => {
    for (const entry of SETTINGS_INDEX) {
      const needle = `id="${entry.id}"`;
      expect(source.includes(needle), `${entry.id} is missing ${needle}`).toBe(true);
    }
    for (const id of ABOUT_IDS) {
      expect(pageSource.includes(`id="${id}"`), `${id} is defined in AboutSection.js`).toBe(false);
    }
  });

  it("keeps labels in the source", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(source.includes(entry.label), `${entry.label} is missing`).toBe(true);
    }
  });

  it("covers every settings section", () => {
    const sections = new Set(SETTINGS_INDEX.map((entry) => entry.section));
    for (const id of sectionIds()) expect(sections.has(id), `section ${id} has no entries`).toBe(true);
  });

  it("keeps the about entries in AboutSection.js", () => {
    for (const id of ABOUT_IDS) expect(aboutSource.includes(`id="${id}"`), `AboutSection.js is missing ${id}`).toBe(true);
  });

  it("has hints and keywords for every entry", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(typeof entry.hint).toBe("string");
      expect(entry.hint.length).toBeGreaterThan(0);
      expect(Array.isArray(entry.keywords)).toBe(true);
      expect(entry.keywords.length).toBeGreaterThan(0);
    }
  });
});
