const PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/gu;
const EMOJI_COMPONENT_RE = /[︎️‍⃣]/g;
const EMOJI_MODIFIER_RE = /[\u{1F3FB}-\u{1F3FF}]/gu;
const KEYCAP_RE = /([0-9#*])️?⃣/g;
const FLAG_RE = /[\u{1F1E6}-\u{1F1FF}]{2}/gu;
const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function stripEmoji(text) {
  return String(text ?? "")
    .replace(KEYCAP_RE, "$1")
    .replace(FLAG_RE, "")
    .replace(PICTOGRAPHIC_RE, "")
    .replace(EMOJI_MODIFIER_RE, "")
    .replace(EMOJI_COMPONENT_RE, "");
}

export function stripAnsi(text) {
  return String(text ?? "").replace(ANSI_RE, "");
}

export function sanitizeLogText(text) {
  return stripEmoji(stripAnsi(text));
}

const TIMESTAMP_PATTERNS = [
  /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)\]?\s*/,
  /^\[?(\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?)\]?\s*/,
];

const LEVEL_ALIASES = {
  log: "info",
  info: "info",
  notice: "info",
  warn: "warn",
  warning: "warn",
  error: "error",
  err: "error",
  fatal: "error",
  crit: "error",
  critical: "error",
  debug: "debug",
  trace: "debug",
  verbose: "debug",
};

const LEVEL_TOKEN_RE = /(?:^|[\s|:])(?:\[(LOG|INFO|WARN|WARNING|ERROR|ERR|FATAL|DEBUG|TRACE|CRIT|CRITICAL|NOTICE)\]|\b(ERROR|WARN|WARNING|FATAL|DEBUG|TRACE|INFO)\b)[\s|:]*/i;

export const LOG_LEVELS = ["all", "info", "warn", "error", "debug"];

export const SOURCE_ALL = "all";

const SOURCE_TOKEN_RE = /\[([^\[\]\s][^\[\]]{0,60})\]/g;

function matchTimestamp(text) {
  for (const pattern of TIMESTAMP_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      return { timestamp: match[1], rest: text.slice(match[0].length) };
    }
  }
  return { timestamp: null, rest: text };
}

function detectLevel(text) {
  const match = text.match(LEVEL_TOKEN_RE);
  if (!match) {
    if (/^\s*(?:uncaught\s+)?(?:error|exception)\b/i.test(text)) return { level: "error", rest: text };
    if (/^\s*throw\b/i.test(text)) return { level: "error", rest: text };
    return { level: "info", rest: text };
  }
  const token = (match[1] || match[2] || "").toLowerCase();
  const level = LEVEL_ALIASES[token] || "info";
  const rest = (text.slice(0, match.index) + " " + text.slice(match.index + match[0].length)).trim();
  return { level, rest };
}

function detectSource(text) {
  const trimmed = text.trimStart();
  let source = null;
  let consumed = 0;
  SOURCE_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = SOURCE_TOKEN_RE.exec(trimmed))) {
    if (match.index !== consumed) break;
    const token = match[1].trim();
    if (!token || /^\d+$/.test(token) || /^[\d\s.:/,-]+$/.test(token)) break;
    source = source ? `${source}/${token}` : token;
    consumed = match.index + match[0].length;
    if (source.length > 80) break;
  }
  if (!source) return { source: null, rest: text };
  return { source, rest: trimmed.slice(consumed).trimStart() };
}

export function parseLogLine(raw, index = 0) {
  const text = sanitizeLogText(raw);
  const { timestamp, rest: afterTimestamp } = matchTimestamp(text);
  const { level, rest: afterLevel } = detectLevel(afterTimestamp);
  const { source, rest: message } = detectSource(afterLevel.trimStart());
  return {
    id: index,
    raw: text,
    timestamp,
    level,
    source,
    message: message || "",
  };
}

export function parseLogLines(lines) {
  return lines.map((line, index) => parseLogLine(line, index));
}

export function extractSources(entries) {
  const seen = new Set();
  for (const entry of entries) {
    if (entry.source) seen.add(entry.source);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export function countByLevel(entries) {
  const counts = { all: entries.length, info: 0, warn: 0, error: 0, debug: 0 };
  for (const entry of entries) {
    if (counts[entry.level] !== undefined) counts[entry.level] += 1;
  }
  return counts;
}

export function filterEntries(entries, { query = "", level = "all", source = SOURCE_ALL } = {}) {
  const needle = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (level !== "all" && entry.level !== level) return false;
    if (source !== SOURCE_ALL && entry.source !== source) return false;
    if (!needle) return true;
    return entry.raw.toLowerCase().includes(needle);
  });
}

export function splitHighlight(text, query) {
  const needle = String(query ?? "").trim();
  if (!needle) return [{ text, match: false }];
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts = [];
  let cursor = 0;
  let found = lowerText.indexOf(lowerNeedle, cursor);
  while (found !== -1) {
    if (found > cursor) parts.push({ text: text.slice(cursor, found), match: false });
    parts.push({ text: text.slice(found, found + needle.length), match: true });
    cursor = found + needle.length;
    found = lowerText.indexOf(lowerNeedle, cursor);
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts.length ? parts : [{ text, match: false }];
}

export const FOLLOW_THRESHOLD_PX = 24;

export function isNearBottom({ scrollTop, scrollHeight, clientHeight }, threshold = FOLLOW_THRESHOLD_PX) {
  return scrollHeight - clientHeight - scrollTop <= threshold;
}

function indexOfId(entries, id) {
  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index].id === id) return index;
  }
  return -1;
}

export function anchorOffset(before, after, anchorId) {
  if (!anchorId) return 0;
  const beforeIndex = indexOfId(before, anchorId);
  const afterIndex = indexOfId(after, anchorId);
  if (beforeIndex === -1 || afterIndex === -1) return 0;
  return beforeIndex - afterIndex;
}

export function anchorCorrectionPx(before, after, anchorId, rowHeight) {
  return anchorOffset(before, after, anchorId) * rowHeight;
}

export function mergeLogLines(existing, incoming, limit) {
  if (!incoming.length) return existing;
  const next = existing.concat(incoming);
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function droppedCount(beforeLength, incomingLength, limit) {
  return Math.max(0, beforeLength + incomingLength - limit);
}

export function formatCount(value) {
  return new Intl.NumberFormat("en-US").format(value);
}

export function toDownloadText(entries) {
  return entries.map((entry) => entry.raw).join("\n");
}

export function downloadFileName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `console-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.log`;
}

export function backoffDelay(attempt, { baseMs = 1000, maxMs = 30000 } = {}) {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
}

export function isJsonLike(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function prettyJson(text) {
  try {
    return JSON.stringify(JSON.parse(String(text).trim()), null, 2);
  } catch {
    return String(text);
  }
}
