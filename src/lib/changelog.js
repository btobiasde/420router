import fs from "node:fs";
import path from "node:path";

const VERSION_HEADING = /^#{1,2}\s+v?(\d+(?:\.\d+)*(?:-[0-9A-Za-z.]+)?)(?:\s*\((\d{4}-\d{2}-\d{2})\))?\s*$/;
const SECTION_HEADING = /^#{2,3}\s+(.+?)\s*$/;
const LIST_ITEM = /^\s*[-*]\s+(.*)$/;

function stripMarkdown(text) {
  return String(text || "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function makeItem(raw) {
  const source = String(raw || "").trim();
  const bold = source.match(/^\*\*([^*]+)\*\*\s*:\s*(.*)$/);
  const plain = bold ? null : source.match(/^([^:\/]{1,60}):\s+(.*)$/);
  const named = bold || plain;
  if (named) {
    const name = stripMarkdown(named[1]);
    const text = stripMarkdown(named[2]);
    if (name && text) return { name, text };
  }
  const line = stripMarkdown(source);
  return line ? { name: null, text: line } : null;
}

export function parseChangelog(text) {
  const versions = [];
  if (typeof text !== "string" || !text.trim()) return versions;

  let version = null;
  let section = null;
  let pending = null;

  const flushItem = () => {
    if (!pending || !section) {
      pending = null;
      return;
    }
    const item = makeItem(pending);
    if (item) section.items.push(item);
    pending = null;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, "");
    const versionMatch = line.match(VERSION_HEADING);
    if (versionMatch) {
      flushItem();
      version = {
        version: versionMatch[1],
        date: versionMatch[2] || null,
        sections: [],
      };
      versions.push(version);
      section = null;
      continue;
    }
    if (!version) continue;

    const sectionMatch = line.match(SECTION_HEADING);
    if (sectionMatch) {
      flushItem();
      section = { title: stripMarkdown(sectionMatch[1]), items: [] };
      version.sections.push(section);
      continue;
    }

    const itemMatch = line.match(LIST_ITEM);
    if (itemMatch) {
      flushItem();
      pending = itemMatch[1];
      continue;
    }

    if (!line.trim() || /^\s*[-*]\s*$/.test(line)) {
      flushItem();
      continue;
    }

    if (pending) {
      pending += ` ${line.trim()}`;
    } else if (/^\s+\S/.test(line) && section?.items.length) {
      const last = section.items[section.items.length - 1];
      last.text = stripMarkdown(`${last.text} ${line.trim()}`);
    }
  }
  flushItem();

  return versions.filter((entry) => entry.sections.length > 0 || entry.version);
}

let cachedChangelog = null;

export function readChangelog() {
  if (cachedChangelog) return cachedChangelog;
  try {
    const file = path.join(process.cwd(), "CHANGELOG.md");
    cachedChangelog = parseChangelog(fs.readFileSync(file, "utf-8"));
  } catch {
    cachedChangelog = [];
  }
  return cachedChangelog;
}

export function isLegacyVersion(version) {
  const major = parseInt(String(version || "0").split(".")[0], 10);
  return Number.isFinite(major) && major < 1;
}

export function changelogDateFor(versions, current) {
  const wanted = String(current || "").replace(/^v/i, "");
  const base = wanted.split("-")[0];
  const match = (versions || []).find((entry) => entry.version === wanted || entry.version === base);
  return match?.date || null;
}
