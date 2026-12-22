const path = require("node:path");
const fs = require("node:fs");

// The native oxide scanner finds no files on some Windows setups, so Tailwind
// emits an empty utilities layer. Collect the source files here and feed their
// contents to the scanner instead of letting it read from disk.
const projectRoot = __dirname;
const SOURCE_DIR = path.join(projectRoot, "src");
const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mdx", ".html", ".vue", ".svelte", ".astro"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);

function collectFiles(dir, files = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collectFiles(full, files);
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(full);
    }
  }
  return files;
}

const sources = collectFiles(SOURCE_DIR).map((file) => ({
  content: fs.readFileSync(file, "utf8"),
  extension: path.extname(file).slice(1),
}));

async function patchScanner() {
  const { Scanner } = await import("@tailwindcss/oxide");
  if (Scanner.prototype.scan.__contentScanned) return;
  const original = Scanner.prototype.scan;
  const patched = function scanWithSources() {
    const found = new Set(original.call(this));
    // A scanner only consumes the first entry of a batch and goes dead after
    // that call, so scan every file with its own scanner.
    for (const source of sources) {
      const scanner = new Scanner({ sources: [] });
      for (const candidate of scanner.scanFiles([source])) found.add(candidate);
    }
    return [...found];
  };
  patched.__contentScanned = true;
  Scanner.prototype.scan = patched;
}

module.exports = () => ({
  postcssPlugin: "oxide-fix",
  async Once() {
    await patchScanner();
  },
});
module.exports.postcss = true;
