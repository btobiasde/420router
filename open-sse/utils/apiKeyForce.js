import { parseSuffix } from "../translator/concerns/thinkingUnified.js";

export function normalizeForceModelName(modelStr) {
  let name = String(modelStr || "").trim();
  if (!name) return "";
  if (name.toLowerCase().startsWith("9router/")) name = name.slice("9router/".length);
  const { cleanModel } = parseSuffix(name);
  return (cleanModel || name).trim().toLowerCase();
}

export function expandForceModelNames(modelStr) {
  const n = normalizeForceModelName(modelStr);
  if (!n) return [];
  const names = new Set([n]);
  if (n.includes("/")) names.add(n.slice(n.indexOf("/") + 1));
  return [...names];
}

export function parseForceRules(raw) {
  if (!raw) return [];
  let list = raw;
  if (typeof raw === "string") {
    try { list = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((row) => ({
      model: String(row?.model || "").trim(),
      effort: String(row?.effort || "").trim(),
    }))
    .filter((row) => row.model || row.effort);
}

export function migrateLegacyForceRules(keyRecord) {
  const rules = parseForceRules(keyRecord?.forceRules);
  if (rules.length) return rules;
  const effort = String(keyRecord?.forceThinking || "").trim();
  if (!effort) return [];
  return [{ model: String(keyRecord?.forceModel || "").trim() || "*", effort }];
}

/**
 * First matching rule wins. Put specific models above `*`.
 * Matches against every candidate (client model, forced model, combo name).
 */
export function matchApiKeyEffort(rules, ...candidates) {
  const list = parseForceRules(rules);
  if (!list.length) return "";
  const names = new Set();
  for (const candidate of candidates) {
    for (const n of expandForceModelNames(candidate)) names.add(n);
  }
  if (!names.size) names.add("*");

  let wildcard = "";
  for (const rule of list) {
    const model = normalizeForceModelName(rule.model) || "*";
    const effort = String(rule.effort || "").trim();
    if (!effort) continue;
    if (model === "*") {
      if (!wildcard) wildcard = effort;
      continue;
    }
    if (names.has(model) || expandForceModelNames(rule.model).some((n) => names.has(n))) {
      return effort;
    }
  }
  return wildcard;
}

export function catalogEntriesForApiKey(keyRecord) {
  if (!keyRecord) return [];
  const seen = new Set();
  const entries = [];
  const push = (id) => {
    const raw = String(id || "").trim();
    if (!raw || raw === "*") return;
    const { cleanModel } = parseSuffix(raw);
    const base = (cleanModel || raw).trim();
    if (!base || seen.has(base)) return;
    seen.add(base);
    entries.push({ id: base, object: "model", owned_by: "9router", created: 0 });
  };
  push(keyRecord.forceModel);
  for (const rule of migrateLegacyForceRules(keyRecord)) {
    if (!rule.model || rule.model === "*") continue;
    const { cleanModel } = parseSuffix(rule.model);
    const base = (cleanModel || rule.model).trim();
    push(base);
    if (rule.effort && base) {
      const suffixed = `${base}(${rule.effort})`;
      if (!seen.has(suffixed)) {
        seen.add(suffixed);
        entries.push({ id: suffixed, object: "model", owned_by: "9router", created: 0 });
      }
    }
  }
  return entries;
}
