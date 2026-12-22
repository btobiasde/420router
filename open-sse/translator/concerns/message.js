import { OPENAI_BLOCK } from "../schema/index.js";

// Client billing metadata must not become cached system instructions.
export function stripAnthropicBillingHeader(text) {
  if (typeof text !== "string") return "";
  return text.replace(/^x-anthropic-billing-header:[^\n]*(?:\r?\n)?/i, "");
}

// Collapse text-only content arrays to the string shape expected by plain
// OpenAI-compatible endpoints. Preserve arrays whenever a non-text part exists.
// Cache-aware targets retain arrays that carry cache_control markers.
export function collapseTextParts(parts, opts = {}) {
  if (
    parts.length > 0
    && parts.every((part) => part?.type === OPENAI_BLOCK.TEXT)
    && !(opts.preserveCacheControl && parts.some((part) => part?.cache_control))
  ) {
    return parts.map((part) => part.text || "").join("\n");
  }
  return parts;
}
