// Model upgrade suggestions for combos and aliases: a newer model of the same
// line at the same provider, or a member the provider no longer serves.

import { parseSuffix } from "open-sse/translator/concerns/thinkingUnified.js";
import { getCombos, getModelAliases, getSettings } from "@/lib/localDb";
import { getGoneModels } from "@/lib/db/repos/requestErrorsRepo.js";
import { modelKey } from "./releases.js";
import { versionOf, isNewer, getRoutableEntries } from "./overview.js";

const GONE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGE_CHARS = 200;
const UNKNOWN_MODEL_MESSAGE = "Not in the model list of this provider";
const VERSION_RE = /(^|-|[a-z])(\d{1,2})(?:-(\d{1,2}))?(?=-|$)/;

export function lineOf(model) {
  const key = modelKey(model);
  const match = VERSION_RE.exec(key);
  if (!match) return null;
  return key.slice(0, match.index + match[1].length) + "#" + key.slice(match.index + match[0].length);
}

export function findUpgrade(entry, entries) {
  if (!entry || entry.kind !== "model") return null;
  const line = lineOf(entry.model);
  if (!line) return null;
  const current = versionOf(entry.model);
  let best = null;
  for (const candidate of entries) {
    if (candidate.kind !== "model" || !candidate.connected || candidate.provider !== entry.provider) continue;
    if (lineOf(candidate.model) !== line) continue;
    if (versionOf(candidate.model) <= current) continue;
    if (!best || isNewer(candidate, best)) best = candidate;
  }
  return best;
}

export function replacementFromMessage(message) {
  const match = /use\s+([A-Za-z0-9._:\/-]+)\s+instead/i.exec(String(message || ""));
  return match ? match[1] : null;
}

export function ignoreKey(scope, name, model, suggested) {
  return `${scope}:${name}|${model}|${suggested || "gone"}`;
}

// The suffix "(...)" that parseSuffix recognized, so a suggestion keeps it.
function suffixTextOf(raw) {
  const match = /\(([^()]+)\)\s*$/.exec(raw);
  if (!match) return "";
  return raw.slice(match.index);
}

export function buildSuggestions({ combos, aliases, entries, gone, ignored }) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const comboNames = new Set(combos.map((combo) => combo.name));
  const aliasNames = new Set(Object.keys(aliases || {}));
  const ignoredSet = new Set(Array.isArray(ignored) ? ignored : []);
  const connectedPrefixes = new Set(entries.filter((entry) => entry.kind === "model" && entry.connected).map((entry) => entry.id.slice(0, entry.id.indexOf("/"))));
  const items = [];

  const suggest = (entry, prefix, suffix) => {
    const upgrade = findUpgrade(entry, entries);
    if (!upgrade) return null;
    const suggested = upgrade.id + suffix;
    return { suggested, suggestedName: upgrade.name || upgrade.model, releaseDate: upgrade.releaseDate || null, reason: "newer" };
  };

  const evaluate = ({ scope, comboId, comboName, index, alias, model }) => {
    const raw = String(model || "").trim();
    if (!raw) return;
    const { cleanModel } = parseSuffix(raw);
    const suffix = /\(([^()]+)\)\s*$/.test(raw) ? suffixTextOf(raw) : "";
    const stripped = String(cleanModel || raw).trim();
    if (comboNames.has(stripped) || aliasNames.has(raw) || aliasNames.has(stripped)) return;
    const name = comboName || alias;
    const slash = stripped.indexOf("/");
    const entry = byId.get(stripped);

    if (!entry) {
      // A provider that is not connected is no model problem: only an id missing
      // from the list of a connected provider is reported.
      if (slash <= 0 || !connectedPrefixes.has(stripped.slice(0, slash))) return;
      const key = ignoreKey(scope, name, raw, null);
      items.push({
        key, scope, comboId, comboName, index, alias, model: raw,
        kind: "gone", suggested: null, suggestedName: null, releaseDate: null, reason: null,
        gone: { status: null, at: null, message: UNKNOWN_MODEL_MESSAGE },
        ignored: ignoredSet.has(key),
      });
      return;
    }

    const goneHit = (gone || []).find((hit) => hit.provider === entry.provider && hit.model === entry.model);
    let kind = null;
    let pick = null;
    let reason = null;
    if (goneHit) {
      kind = "gone";
      const prefix = raw.split("/")[0];
      const replacement = replacementFromMessage(goneHit.message);
      if (replacement && prefix) {
        const candidate = byId.get(`${prefix}/${replacement}`);
        if (candidate && candidate.connected) {
          pick = { suggested: candidate.id + suffix, suggestedName: candidate.name || candidate.model, releaseDate: candidate.releaseDate || null, reason: "replacement" };
        }
      }
      if (!pick) pick = suggest(entry, prefix, suffix);
      reason = pick?.reason || null;
    } else {
      pick = suggest(entry, raw.split("/")[0], suffix);
      if (!pick) return;
      kind = "upgrade";
    }

    const suggested = pick?.suggested || null;
    const key = ignoreKey(scope, name, raw, suggested);
    items.push({
      key, scope, comboId, comboName, index, alias, model: raw,
      kind, suggested, suggestedName: pick?.suggestedName || null, releaseDate: pick?.releaseDate || null,
      reason: pick?.reason || reason,
      gone: goneHit ? { status: goneHit.status, at: goneHit.at, message: String(goneHit.message || "").slice(0, MAX_MESSAGE_CHARS) } : null,
      ignored: ignoredSet.has(key),
    });
  };

  for (const combo of combos) {
    (combo.models || []).forEach((model, index) => evaluate({ scope: "combo", comboId: combo.id, comboName: combo.name, index, model }));
  }
  for (const alias of Object.keys(aliases || {}).sort()) {
    evaluate({ scope: "alias", alias, model: aliases[alias] });
  }

  return { items, checkedAt: new Date().toISOString() };
}

export async function getUpgradeSuggestions() {
  const [combos, aliases, settings, entries, gone] = await Promise.all([
    getCombos(), getModelAliases(), getSettings(), getRoutableEntries(), getGoneModels(Date.now() - GONE_WINDOW_MS),
  ]);
  const ignored = Array.isArray(settings?.ignoredModelUpgrades) ? settings.ignoredModelUpgrades : [];
  return buildSuggestions({ combos: combos || [], aliases: aliases || {}, entries: entries || [], gone: gone || [], ignored });
}
