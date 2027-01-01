import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NAV_GROUPS, getNavItems, getSectionTabs, isSectionActive } from "../../src/shared/constants/navigation.js";

const items = NAV_GROUPS.flatMap((group) => group.items);
const active = (pathname) => items.filter((item) => !item.parent && isSectionActive(pathname, item)).map((item) => item.href);

describe("navigation", () => {
  it("has a page for every entry and a sidebar entry for every parent", () => {
    for (const item of items) {
      expect(fs.existsSync(path.resolve(__dirname, "../../src/app/(dashboard)", `.${item.href}`, "page.js")), item.href).toBe(true);
      if (item.parent) expect(items.find((other) => other.href === item.parent && !other.parent), item.href).toBeTruthy();
    }
  });

  it("marks exactly one sidebar entry, also on tabs and detail pages", () => {
    expect(active("/dashboard")).toEqual(["/dashboard"]);
    expect(active("/dashboard/models/free")).toEqual(["/dashboard/models"]);
    expect(active("/dashboard/settings/pricing")).toEqual(["/dashboard/models"]);
    expect(active("/dashboard/media-providers/image")).toEqual(["/dashboard/providers"]);
    expect(active("/dashboard/providers/claude")).toEqual(["/dashboard/providers"]);
    expect(active("/dashboard/events")).toEqual(["/dashboard/limits"]);
  });

  it("shows the tabs of a section and only what the role may open", () => {
    const tabs = getSectionTabs("/dashboard/models/free", "admin");
    expect(tabs.map((tab) => tab.label)).toEqual(["Catalog", "Free models", "Pricing"]);
    expect(tabs.filter((tab) => tab.active).map((tab) => tab.href)).toEqual(["/dashboard/models/free"]);
    expect(getSectionTabs("/dashboard/usage", "admin")).toEqual([]);
    expect(getSectionTabs("/dashboard/providers", "operator")).toEqual([]);
    expect(getNavItems("operator").map((item) => item.href).sort()).toEqual(["/dashboard/account", "/dashboard/combos", "/dashboard/limits", "/dashboard/providers", "/dashboard/usage"]);
  });
});
