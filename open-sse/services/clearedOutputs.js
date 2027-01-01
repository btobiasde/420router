// Puts tool outputs back that a client has cleared from its history.
//
// Kilo Code and OpenCode replace old tool outputs with a fixed text to save tokens.
// On Anthropic that costs more than it saves: the cached prefix no longer matches, so
// the conversation behind the first cleared output is written again at 40 times the
// price of reading it (27 passes in three days: 63 $ written again, 8 $ of reads
// saved), and the model loses its thinking behind that point.
//
// So the router remembers the outputs and sends the history as it was. Once the
// context gets large the client's version counts, for everything it has cleared so
// far: one rewrite instead of one per pass. Outputs are kept in memory only.

import { CLAUDE_BLOCK, ROLE } from "../translator/schema/index.js";
import { textSize } from "../utils/sharedJson.js";
import { isCleared } from "./clearedHistoryCache.js";

const LIMITS = {
  // Leaves room for the client's own compaction below 1M.
  maxContextTokens: 750 * 1000,
  maxStore: 256 * 1000 * 1000,
  // A longer pause has lost the cache anyway.
  keepMs: 2 * 60 * 60 * 1000,
};

// On globalThis because Next bundles this module more than once.
const g = (globalThis.__clearedOutputs ??= { items: new Map(), size: 0 });

function remember(key, content, now) {
  const known = g.items.get(key);
  const item = known && known.content === content ? known : { content, size: textSize(content), released: false };
  g.size += item.size - (known?.size || 0);
  g.items.delete(key);
  item.at = now;
  g.items.set(key, item);
}

function prune(now, limits) {
  for (const [key, item] of g.items) {
    if (now - item.at <= limits.keepMs && g.size <= limits.maxStore) break;
    g.items.delete(key);
    g.size -= item.size;
  }
}

/**
 * Restores cleared outputs in `body.messages` and remembers all others.
 * `contextTokens` is the size of the previous request of this conversation.
 * @returns {null | { restored: number, released: number }}
 */
export function restoreClearedOutputs(body, owner, { contextTokens = 0, now = Date.now(), limits = LIMITS } = {}) {
  if (!owner || !Array.isArray(body?.messages)) return null;
  const cleared = [];
  body.messages.forEach((msg, at) => {
    if (msg?.role !== ROLE.USER || !Array.isArray(msg.content)) return;
    msg.content.forEach((block, part) => {
      if (block?.type !== CLAUDE_BLOCK.TOOL_RESULT || !block.tool_use_id) return;
      const key = `${owner}|${block.tool_use_id}`;
      if (!isCleared(block)) {
        remember(key, block.content, now);
        return;
      }
      const item = g.items.get(key);
      if (!item) return;
      item.at = now;
      if (!item.released) cleared.push({ at, part, item });
    });
  });
  prune(now, limits);
  if (!cleared.length) return null;

  if (contextTokens > limits.maxContextTokens) {
    for (const { item } of cleared) item.released = true;
    return { restored: 0, released: cleared.length };
  }
  const messages = [...body.messages];
  for (const { at, part, item } of cleared) {
    if (messages[at] === body.messages[at]) messages[at] = { ...messages[at], content: [...messages[at].content] };
    messages[at].content[part] = { ...messages[at].content[part], content: item.content };
  }
  body.messages = messages;
  return { restored: cleared.length, released: 0 };
}

// For the hand-over between two containers.
export const clearedOutputsStore = {
  entries: () => g.items.entries(),
  add(key, { content, released, at }) {
    if (g.items.has(key) || content === undefined) return false;
    const size = textSize(content);
    g.items.set(key, { content, size, released: released === true, at: Number(at) || 0 });
    g.size += size;
    return true;
  },
};

export function resetClearedOutputs() {
  g.items.clear();
  g.size = 0;
}
