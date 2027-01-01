// Hands the conversation memory over to the next container during a deploy.
//
// Restored screenshots and tool outputs and the ids of running threads exist in memory
// only. Without a hand-over every deploy would send those conversations with holes
// again: one full cache rewrite each. The new container therefore reads them from the
// old one before it takes traffic. Nothing is written to disk.

import { removedMediaStore } from "./removedMedia.js";
import { clearedOutputsStore } from "./clearedOutputs.js";
import { upstreamThreadStore } from "./upstreamThreads.js";

const STORES = { media: removedMediaStore, outputs: clearedOutputsStore, threads: upstreamThreadStore };

/** One JSON line per entry: [store, key, entry]. */
export function* exportMemory() {
  for (const [name, store] of Object.entries(STORES)) {
    for (const [key, entry] of store.entries()) yield `${JSON.stringify([name, key, entry])}\n`;
  }
}

/** Takes one line over. Entries this process already has are newer and stay. */
export function importMemoryLine(line) {
  const [name, key, entry] = JSON.parse(line);
  if (typeof key !== "string" || !entry || typeof entry !== "object") return false;
  return STORES[name]?.add(key, entry) === true;
}
