// Kilo Code and OpenCode shrink a long conversation by replacing old tool outputs
// with a fixed text. Each pass clears the outputs between the end of the last pass
// and the newest ones, so everything up to the end of the last pass stays the same.
// Anthropic only finds a cached prefix at a breakpoint an earlier request has set
// (or up to 20 blocks behind one). Without a breakpoint at that place every pass
// wrote the whole conversation again (400K tokens and more).
//
// So the end of the cleared part always carries a breakpoint, and the first request
// after a new pass also carries one at the previous end, where it reads the cache.

import { ROLE, CLAUDE_BLOCK } from "../translator/schema/index.js";

const CLEARED_TEXT = "[Old tool result content cleared]";
const CACHE_CONTROL = { type: "ephemeral", ttl: "1h" };
const MAX_BREAKPOINTS = 4;
const CONVERSATIONS_KEPT = 2000;

// On globalThis because Next bundles this module more than once.
const ends = (globalThis.__clearedHistoryEnds ??= new Map());

export function isCleared(block) {
  if (block?.type !== CLAUDE_BLOCK.TOOL_RESULT) return false;
  const { content } = block;
  const text = Array.isArray(content) && content.length === 1 ? content[0]?.text : content;
  return typeof text === "string" && text.trim() === CLEARED_TEXT;
}

const marked = (blocks) => (Array.isArray(blocks) ? blocks.filter((block) => block?.cache_control) : []);

/**
 * Set the breakpoints for a history with cleared tool outputs. Runs after the
 * regular breakpoints are placed and changes nothing in other conversations.
 * Returns true on the first request after more outputs were cleared.
 */
export function anchorClearedHistory(body, sessionId) {
  const messages = body?.messages;
  if (!sessionId || !Array.isArray(messages) || !messages.length) return false;
  const key = `${sessionId}|${body.model}`;
  const cleared = messages.flatMap((msg) => (msg?.role === ROLE.USER && Array.isArray(msg.content) ? msg.content.filter(isCleared) : []));
  const end = cleared.at(-1);
  const known = ends.get(key);
  ends.delete(key);
  if (!end) return false;

  // The same request again (retry, next account) must get the same breakpoints.
  const previousId = known?.count === messages.length ? known.previousId : known?.endId;
  ends.set(key, { endId: end.tool_use_id, previousId, count: messages.length });
  if (ends.size > CONVERSATIONS_KEPT) ends.delete(ends.keys().next().value);

  const previous = cleared.find((block) => block.tool_use_id === previousId);
  const anchors = [...new Set([previous, end])].filter((block) => block && !block.cache_control);

  // Room for them: the final tool results cover the last assistant turn, and the
  // system prompt covers the tools in front of it.
  const last = messages.at(-1);
  const tail = last.role === ROLE.USER ? marked(last.content) : [];
  const assistant = messages.flatMap((msg) => (msg?.role === ROLE.ASSISTANT ? marked(msg.content) : []));
  const system = marked(body.system);
  const tools = marked(body.tools);
  let total = messages.reduce((sum, msg) => sum + marked(msg?.content).length, 0) + system.length + tools.length + anchors.length;
  for (const block of [...(tail.length ? assistant : []), ...(system.length ? tools : [])]) {
    if (total <= MAX_BREAKPOINTS) break;
    delete block.cache_control;
    total -= 1;
  }
  if (total > MAX_BREAKPOINTS) return false;
  for (const block of anchors) block.cache_control = { ...CACHE_CONTROL };
  return !!previous && previous !== end;
}
