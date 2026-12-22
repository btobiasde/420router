// Regenerates src/shared/constants/providerIds.data.js from the provider registry.
// Header and Sidebar import that data instead of the registry, so the registry
// (all provider transports and model lists) stays out of the first-load bundle.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const REGISTRY = join(ROOT, "open-sse", "providers", "registry");
const OUTPUT = join(ROOT, "src", "shared", "constants", "providerIds.data.js");

const entries = [];
for (const file of readdirSync(REGISTRY).filter((f) => f.endsWith(".js") && f !== "index.js")) {
  const src = readFileSync(join(REGISTRY, file), "utf8");
  const id = (src.match(/^\s*id:\s*"([^"]+)"/m) || [])[1];
  if (!id) continue;
  const alias = (src.match(/^\s*alias:\s*"([^"]+)"/m) || [])[1];
  const uiAlias = (src.match(/^\s*uiAlias:\s*"([^"]+)"/m) || [])[1];
  entries.push({ id, alias: uiAlias || alias || id });
}
entries.sort((a, b) => a.id.localeCompare(b.id));

const ids = {};
const idToAlias = {};
const aliasToId = {};
for (const e of entries) {
  ids[e.id] = true;
  idToAlias[e.id] = e.alias;
  aliasToId[e.alias] = e.id;
}

const out = `export const PROVIDER_IDS = ${JSON.stringify(ids)};

export const ID_TO_ALIAS = ${JSON.stringify(idToAlias)};

export const ALIAS_TO_ID = ${JSON.stringify(aliasToId)};
`;
writeFileSync(OUTPUT, out);
console.log(`wrote ${entries.length} providers to ${OUTPUT}`);
