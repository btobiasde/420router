// Helpers for request bodies that can be tens of megabytes large (screenshots as
// base64). Strings are immutable, so copies share them: copying the tree costs next
// to nothing, copying the text would cost its full size on every attempt.

import { createHash } from "node:crypto";

// Media data is compared by length and samples. Everything else is hashed in full.
const SAMPLED_FROM_CHARS = 64 * 1024;
const SAMPLE_CHARS = 4096;

/** Deep copy of a JSON value. Objects and arrays are new, strings are shared. */
export function cloneJson(value) {
  if (Array.isArray(value)) return value.map(cloneJson);
  if (!value || typeof value !== "object") return value;
  const copy = {};
  for (const key of Object.keys(value)) copy[key] = cloneJson(value[key]);
  return copy;
}

/** Characters held by the strings of a JSON value, a close estimate of its size. */
export function textSize(value) {
  if (typeof value === "string") return value.length;
  if (!value || typeof value !== "object") return 0;
  let size = 0;
  for (const key of Object.keys(value)) size += textSize(value[key]);
  return size;
}

function feed(hash, value) {
  if (typeof value === "string") {
    if (value.length > SAMPLED_FROM_CHARS) {
      const middle = Math.floor(value.length / 2);
      hash.update(`s${value.length}:`);
      hash.update(value.slice(0, SAMPLE_CHARS));
      hash.update(value.slice(middle, middle + SAMPLE_CHARS));
      hash.update(value.slice(-SAMPLE_CHARS));
    } else {
      hash.update(`t${value.length}:`);
      hash.update(value);
    }
    return;
  }
  if (!value || typeof value !== "object") {
    hash.update(`${value};`);
    return;
  }
  if (Array.isArray(value)) {
    hash.update(`[${value.length}`);
    for (const item of value) feed(hash, item);
    return;
  }
  hash.update("{");
  for (const key of Object.keys(value)) {
    // Cache markers move with every request and are not part of the content.
    if (key === "cache_control" || value[key] === undefined) continue;
    hash.update(`${key}=`);
    feed(hash, value[key]);
  }
  hash.update("}");
}

/** Hash of JSON values, cache markers left out. */
export function hashJson(...values) {
  const hash = createHash("sha256");
  for (const value of values) feed(hash, value);
  return hash.digest("base64url");
}
