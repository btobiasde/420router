// Puts screenshots back that Claude Code left out of a request.
//
// Claude Code sends the whole conversation every time. Once its images pass about
// 80 MB it replaces a batch of the oldest ones with a short note, and again after
// every further 10 MB. Each batch changes messages deep in the history: Anthropic
// then writes the whole conversation to the cache again (700K tokens and more) and
// drops every thinking block behind the first changed message.
//
// Anthropic accepts 128 MB. So the router remembers the images of a conversation and
// puts them back in place, which keeps the request identical to the one before. Only
// when that limit comes close it removes images itself, many at once instead of a
// few every ten minutes. Images are kept in memory only.

import { CLAUDE_BLOCK, ROLE } from "../translator/schema/index.js";
import { textSize } from "../utils/sharedJson.js";

const MB = 1000 * 1000;
export const REMOVED_NOTE = "[media removed: request limit. You have already seen this, and what you concluded from it still stands. It made room for newer images and documents. Re-reading pushes out others and re-sends everything, so don't re-read them all.]";
const REMOVED = /^\[media removed: request limit\./;
const MEDIA_TYPES = new Set([CLAUDE_BLOCK.IMAGE, CLAUDE_BLOCK.DOCUMENT]);

const LIMITS = {
  // Request size at which the router starts to remove images, and what it leaves.
  maxRequest: 118 * MB,
  targetRequest: 80 * MB,
  // The API takes 600 images per request.
  maxCount: 580,
  targetCount: 400,
  maxStore: 768 * MB,
  // A longer pause has lost the cache anyway.
  keepMs: 2 * 60 * 60 * 1000,
};

// On globalThis because Next bundles this module more than once.
const g = (globalThis.__removedMedia ??= { items: new Map(), bytes: 0 });

const isMedia = (block) => MEDIA_TYPES.has(block?.type) && block.source?.type === "base64" && typeof block.source.data === "string";
const isNote = (block) => block?.type === CLAUDE_BLOCK.TEXT && typeof block.text === "string" && REMOVED.test(block.text);

function prune(now, limits) {
  for (const [key, item] of g.items) {
    if (now - item.at <= limits.keepMs && g.bytes <= limits.maxStore) break;
    g.items.delete(key);
    g.bytes -= item.size;
  }
}

// Every place in the history that holds an image or the note about a removed one.
function mediaSlots(messages, owner) {
  const slots = [];
  messages.forEach((msg, at) => {
    if (msg?.role !== ROLE.USER || !Array.isArray(msg.content)) return;
    msg.content.forEach((result, part) => {
      if (result?.type !== CLAUDE_BLOCK.TOOL_RESULT || !result.tool_use_id || !Array.isArray(result.content)) return;
      result.content.forEach((block, index) => {
        if (isMedia(block) || isNote(block)) slots.push({ key: `${owner}|${result.tool_use_id}|${index}`, at, part, index, block });
      });
    });
  });
  return slots;
}

// The client may send a smaller version of an image later on. Its version counts then.
function remember(slot, now) {
  let item = g.items.get(slot.key);
  if (isMedia(slot.block)) {
    const { data } = slot.block.source;
    if (!item || item.block.source.data !== data) {
      const { cache_control: _marker, ...block } = slot.block;
      g.bytes += data.length - (item?.size || 0);
      item = { block, size: data.length, removed: item?.removed || false };
    }
  }
  if (!item) return null;
  // Most recently used last, so the oldest conversation is forgotten first.
  item.at = now;
  g.items.delete(slot.key);
  g.items.set(slot.key, item);
  return item;
}

// Copies of the changed messages: the request may still go to another account or model.
function withBlocks(messages, changes) {
  const copy = [...messages];
  const owned = new Set();
  for (const { at, part, index, block } of changes) {
    if (!owned.has(at)) {
      owned.add(at);
      copy[at] = { ...copy[at], content: [...copy[at].content] };
    }
    const id = `${at}.${part}`;
    if (!owned.has(id)) {
      owned.add(id);
      copy[at].content[part] = { ...copy[at].content[part], content: [...copy[at].content[part].content] };
    }
    copy[at].content[part].content[index] = block;
  }
  return copy;
}

/**
 * Puts removed images back into `body.messages` and remembers all others.
 * @returns {null | { restored: number, removed: number, bytes: number }}
 */
export function restoreRemovedMedia(body, owner, { now = Date.now(), limits = LIMITS } = {}) {
  if (!owner || !Array.isArray(body?.messages)) return null;
  const slots = mediaSlots(body.messages, owner);
  if (!slots.length) return null;

  let bytes = textSize(body);
  const kept = [];
  for (const slot of slots) {
    slot.item = remember(slot, now);
    if (!slot.item) continue;
    if (isMedia(slot.block)) bytes -= slot.item.size;
    if (slot.item.removed) continue;
    bytes += slot.item.size;
    kept.push(slot.item);
  }

  let removed = 0;
  if (bytes > limits.maxRequest || kept.length > limits.maxCount) {
    for (const item of kept) {
      if (bytes <= limits.targetRequest && kept.length - removed <= limits.targetCount) break;
      item.removed = true;
      bytes -= item.size;
      removed += 1;
    }
  }

  let restored = 0;
  const changes = [];
  for (const { item, block, at, part, index } of slots) {
    if (!item) continue;
    if (item.removed) {
      // Always the same text, whoever removed the image: another wording would change the history again.
      if (block.text !== REMOVED_NOTE) changes.push({ at, part, index, block: { type: CLAUDE_BLOCK.TEXT, text: REMOVED_NOTE } });
    } else if (isNote(block)) {
      restored += 1;
      changes.push({ at, part, index, block: { ...item.block } });
    }
  }
  if (changes.length) body.messages = withBlocks(body.messages, changes);
  prune(now, limits);
  return { restored, removed, bytes };
}

// For the hand-over between two containers.
export const removedMediaStore = {
  entries: () => g.items.entries(),
  add(key, { block, removed, at }) {
    if (g.items.has(key) || !isMedia(block)) return false;
    const size = block.source.data.length;
    g.items.set(key, { block, size, removed: removed === true, at: Number(at) || 0 });
    g.bytes += size;
    return true;
  },
};

export function resetRemovedMedia() {
  g.items.clear();
  g.bytes = 0;
}
