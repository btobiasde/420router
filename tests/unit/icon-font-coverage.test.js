import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const FONT = path.join(ROOT, "src/app/fonts/material-symbols-outlined.woff2");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(js|jsx|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function iconLiterals() {
  const names = new Set();
  const span = /material-symbols-outlined[^>]*>\s*([a-z][a-z0-9_]{1,48})\s*</g;
  const prop = /\bicon(?:Name)?\s*[:=]\s*\{?\s*["'`]([a-z][a-z0-9_]{1,48})["'`]/g;
  for (const file of walk(path.join(ROOT, "src"))) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(span)) names.add(m[1]);
    for (const m of src.matchAll(prop)) names.add(m[1]);
  }
  return [...names];
}

describe("material symbols subset", () => {
  it("font file exists and is a subset", () => {
    const size = fs.statSync(FONT).size;
    expect(size).toBeGreaterThan(10_000);
    expect(size).toBeLessThan(400_000);
  });

  it("covers every icon name used directly in the UI", () => {
    const manifest = path.join(ROOT, "src/app/fonts/material-symbols-icons.json");
    const covered = new Set(JSON.parse(fs.readFileSync(manifest, "utf8")));
    const missing = iconLiterals().filter((name) => !covered.has(name));
    expect(missing, `run: python scripts/build-icon-font.py  (missing: ${missing.join(", ")})`).toEqual([]);
  });
});
