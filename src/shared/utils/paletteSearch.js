import { getNavItems, NAV_PAGES } from "@/shared/constants/navigation";
import { SETTINGS_INDEX } from "@/shared/constants/settingsIndex";
import { CLI_TOOLS } from "@/shared/constants/cliTools";
import { AI_PROVIDERS } from "@/shared/constants/providers";

export const MAX_RESULTS = 40;

export function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe");
}

export function foldAe(token) {
  return token.replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u");
}

export function formsOf(token) {
  if (!token) return [];
  const folded = foldAe(token);
  return folded === token ? [token] : [token, folded];
}

function tokenForms(raw) {
  const base = normalizeText(raw);
  if (!base) return [];
  const set = new Set([...formsOf(base), ...formsOf(foldAe(base))]);
  return [...set];
}

export function queryTokens(query) {
  const raw = normalizeText(query).split(/[^a-z0-9]+/).filter(Boolean);
  const tokens = [];
  for (const part of raw) {
    const forms = tokenForms(part);
    if (forms.length) tokens.push({ raw: part, forms });
  }
  return tokens;
}

function wordsOf(hay) {
  return hay.split(/[^a-z0-9]+/).filter(Boolean).map((word) => ({ forms: formsOf(word) }));
}

function withinOneEdit(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    const diff = [];
    for (let k = 0; k < la; k += 1) {
      if (a[k] !== b[k]) diff.push(k);
      if (diff.length > 2) return false;
    }
    if (diff.length === 1) return true;
    if (diff.length !== 2) return false;
    const [x, y] = diff;
    return y === x + 1 && a[x] === b[y] && a[y] === b[x];
  }
  const longer = la > lb ? a : b;
  const shorter = la > lb ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < longer.length && j < shorter.length) {
    if (longer[i] === shorter[j]) {
      i += 1;
      j += 1;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    i += 1;
  }
  return true;
}

function scoreWord(variant, word, index) {
  for (const form of word.forms) {
    if (form === variant) return index === 0 ? 16 : 13;
    if (form.startsWith(variant)) return index === 0 ? 10 : 8;
  }
  return -1;
}

function scoreVariant(variant, hay, words) {
  if (!hay) return -1;
  if (hay === variant) return 50;
  let best = -1;
  for (let index = 0; index < words.length; index += 1) {
    const score = scoreWord(variant, words[index], index);
    if (score > best) best = score;
    if (best >= 13) break;
  }
  if (best < 0) {
    for (const word of words) {
      if (word.forms.some((form) => form.includes(variant))) {
        best = 3;
        break;
      }
    }
  }
  if (best < 0 && variant.length >= 5) {
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      for (const form of word.forms) {
        if (form.length >= 4 && withinOneEdit(form, variant)) {
          best = Math.max(best, index === 0 ? 6 : 5);
        } else if (form.length > variant.length && withinOneEdit(form.slice(0, variant.length), variant)) {
          best = Math.max(best, index === 0 ? 5 : 4);
        }
      }
      if (best >= 6) break;
    }
  }
  return best;
}

function scoreField(token, hay, words) {
  let best = -1;
  for (const variant of token.forms) {
    const score = scoreVariant(variant, hay, words);
    if (score > best) best = score;
  }
  return best;
}

const FIELD_WEIGHTS = { title: 5, subtitle: 2.5, keywords: 1.5 };

function prepareEntry(entry) {
  const title = normalizeText(entry?.title);
  const subtitle = normalizeText(entry?.subtitle);
  const keywords = normalizeText(Array.isArray(entry?.keywords) ? entry.keywords.join(" ") : entry?.keywords);
  return {
    title,
    fields: {
      title: { hay: title, words: wordsOf(title) },
      subtitle: { hay: subtitle, words: wordsOf(subtitle) },
      keywords: { hay: keywords, words: wordsOf(keywords) },
    },
  };
}

export function scoreEntry(entry, tokens, prepared = prepareEntry(entry)) {
  if (!tokens.length) return 0;
  let total = 0;
  for (const token of tokens) {
    let best = -1;
    for (const field of Object.keys(FIELD_WEIGHTS)) {
      const { hay, words } = prepared.fields[field];
      const score = scoreField(token, hay, words);
      if (score < 0) continue;
      best = Math.max(best, score * FIELD_WEIGHTS[field]);
    }
    if (best < 0) return -1;
    total += best;
  }
  const joined = normalizeText(tokens.map((token) => token.raw).join(" "));
  if (prepared.title && prepared.title === joined) total += 100;
  return total;
}

export function dedupeEntries(entries) {
  const seenIds = new Set();
  const seenPlaces = new Set();
  const out = [];
  for (const entry of entries) {
    if (!entry?.id || seenIds.has(entry.id)) continue;
    const run = entry.run || {};
    const place = run.type === "external" ? `url:${run.url}` : run.type === "href" ? `href:${run.href}` : "";
    if (place && entry.dedupeByPlace) {
      if (seenPlaces.has(place)) continue;
      seenPlaces.add(place);
    }
    seenIds.add(entry.id);
    out.push(entry);
  }
  return out;
}

export function searchEntries(entries, query, { limit = MAX_RESULTS } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const tokens = queryTokens(query);
  if (!tokens.length) {
    return list
      .map((entry, index) => ({ entry, index, priority: Number(entry?.priority) || 0 }))
      .sort((a, b) => b.priority - a.priority || a.index - b.index)
      .slice(0, limit)
      .map((item) => item.entry);
  }
  const scored = [];
  list.forEach((entry, index) => {
    const score = scoreEntry(entry, tokens, prepareEntry(entry));
    if (score >= 0) scored.push({ entry, index, score });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((item) => item.entry);
}

const REDIRECT_TARGETS = {
  "/dashboard/quota": "/dashboard/limits",
  "/dashboard/mitm": "/dashboard/cli-tools",
  "/dashboard/insights": "/dashboard/usage?tab=savings",
  "/dashboard/overview": "/dashboard",
};

const EXTRA_PAGE_KEYWORDS = {
  "/dashboard": ["overview", "übersicht", "start", "home", "dashboard"],
  "/dashboard/live": ["activity", "aktivität", "live", "echtzeit"],
  "/dashboard/sessions": ["sessions", "sitzungen", "chats", "gespräche"],
  "/dashboard/probes": ["speed tests", "geschwindigkeit", "tempo", "benchmark"],
  "/dashboard/usage": ["usage", "verbrauch", "nutzung", "kosten", "cost", "tokens", "statistik"],
  "/dashboard/limits": ["limits", "limit", "kontingent", "guthaben", "remaining", "restlaufzeit"],
  "/dashboard/events": ["history", "verlauf", "events", "ereignisse", "resets"],
  "/dashboard/combos": ["combos", "kombis", "fallback", "routing"],
  "/dashboard/providers": ["providers", "anbieter", "accounts", "konten", "verbindungen"],
  "/dashboard/proxy-pools": ["proxies", "proxy", "proxy pools", "egress", "ausgang"],
  "/dashboard/models": ["models", "modelle", "catalog", "katalog", "preise", "pricing"],
  "/dashboard/models/free": ["free models", "kostenlos", "gratis", "free"],
  "/dashboard/settings/pricing": ["pricing", "preise", "kosten", "prices"],
  "/dashboard/endpoint": ["api keys", "api schlüssel", "endpoint", "base url", "keys", "schlüssel"],
  "/dashboard/access": ["people and spend", "access", "users", "benutzer", "zugriff", "budget", "spend limits"],
  "/dashboard/cli-tools": ["connect a tool", "cli tools", "tools", "werkzeuge", "clients", "setup", "einrichten"],
  "/dashboard/token-saver": ["token saver", "tokens sparen", "compress", "komprimieren", "savings"],
  "/dashboard/console-log": ["console", "logs", "konsole", "protokoll", "server output"],
  "/dashboard/translator": ["translator", "übersetzer", "translate", "übersetzen", "formate"],
  "/dashboard/profile": ["settings", "einstellungen", "preferences", "profil", "konfiguration", "security", "sicherheit", "backup", "sicherung"],
  "/dashboard/account": ["my account", "mein konto", "account", "konto", "profil", "password", "passwort"],
};

const NAV_PAGE_KEYWORDS = {
  "/dashboard/media-providers/web": ["web", "web search", "web fetch", "websuche", "suche", "search", "internet"],
  "/dashboard/media-providers/embedding": ["embedding", "embeddings", "einbettung", "vektoren", "vectors"],
  "/dashboard/media-providers/image": ["text to image", "image", "images", "bild", "bilder", "text zu bild", "generieren"],
  "/dashboard/media-providers/imageToText": ["image to text", "vision", "bild zu text", "bilderkennung", "ocr"],
  "/dashboard/media-providers/tts": ["text to speech", "tts", "sprache", "sprechen", "vorlesen", "audio"],
  "/dashboard/media-providers/stt": ["speech to text", "stt", "transkript", "diktat", "sprache zu text"],
  "/dashboard/media-providers/video": ["video", "videos", "film", "clip"],
  "/dashboard/media-providers/music": ["music", "musik", "song", "audio", "songs"],
  "/dashboard/media-providers/systemone": ["system one", "systemone", "system 1"],
  "/dashboard/pxpipe": ["pxpipe", "prompt compression", "prompt komprimierung", "compression", "komprimierung", "pipeline"],
  "/dashboard/insights": ["insights", "savings", "einsparungen", "gespart", "saved", "token saver"],
};

export function buildPageEntries(role, features = {}) {
  const out = [];
  for (const item of getNavItems(role, features)) {
    if (REDIRECT_TARGETS[item.href]) continue;
    const extra = EXTRA_PAGE_KEYWORDS[item.href] || [];
    const tabKeyword = item.tab ? [item.tab] : [];
    out.push({
      id: `nav:${item.href}`,
      group: "Pages",
      title: item.label,
      subtitle: item.groupLabel || "Page",
      icon: item.icon,
      keywords: [item.href, ...(item.keywords || []), ...tabKeyword, ...extra].join(" "),
      priority: 5,
      dedupeByPlace: true,
      run: { type: "href", href: item.href },
    });
  }
  return out;
}

export function buildNavPageEntries(role, features = {}) {
  const admin = role === "admin";
  if (!admin) return [];
  const out = [];
  for (const page of NAV_PAGES) {
    const target = REDIRECT_TARGETS[page.prefix] || page.prefix;
    out.push({
      id: `navpage:${page.prefix}`,
      group: "Pages",
      title: page.title,
      subtitle: page.description || "Page",
      icon: page.icon,
      keywords: [page.title, page.description, page.prefix, ...(NAV_PAGE_KEYWORDS[page.prefix] || [])].join(" "),
      priority: 4,
      dedupeByPlace: true,
      run: { type: "href", href: target },
    });
  }
  return out;
}

export function buildSettingsEntries(role) {
  if (role !== "admin") return [];
  return SETTINGS_INDEX.map((item) => ({
    id: `setting:${item.id}`,
    group: "Settings",
    title: item.label,
    subtitle: item.hint || "Settings",
    icon: "settings",
    keywords: [item.id, item.keywords || [], "settings", "einstellungen"].flat().join(" "),
    priority: 3,
    dedupeByPlace: true,
    run: { type: "href", href: `/dashboard/profile?section=${item.section}#${item.id}` },
  }));
}

export function buildCliToolEntries(role) {
  if (role !== "admin") return [];
  return Object.entries(CLI_TOOLS).map(([key, tool]) => ({
    id: `clitool:${tool?.id || key}`,
    group: "Pages",
    title: tool?.name || key,
    subtitle: "CLI tool",
    icon: "extension",
    keywords: [key, tool?.id, tool?.name, tool?.description, "cli", "tool", "werkzeug", "connect", "verbinden"].flat().filter(Boolean).join(" "),
    priority: 3,
    dedupeByPlace: true,
    run: { type: "href", href: `/dashboard/cli-tools/${encodeURIComponent(tool?.id || key)}` },
  }));
}

const TAB_ENTRIES = [
  { key: "usage-overview", href: "/dashboard/usage?tab=overview", title: "Usage: Overview", keywords: "usage overview verbrauch übersicht stats", icon: "bar_chart" },
  { key: "usage-providers", href: "/dashboard/usage?tab=providers", title: "Usage: Providers", keywords: "usage providers verbrauch anbieter provider insights", icon: "bar_chart" },
  { key: "usage-savings", href: "/dashboard/usage?tab=savings", title: "Usage: Savings", keywords: "usage savings insights einsparungen gespart", icon: "savings" },
  { key: "usage-keys", href: "/dashboard/usage?tab=keys", title: "Usage: API keys", keywords: "usage api keys schlüssel verbrauch pro key", icon: "vpn_key" },
  { key: "usage-requests", href: "/dashboard/usage?tab=requests", title: "Usage: Requests", keywords: "usage requests anfragen request details logs", icon: "list" },
  { key: "usage-errors", href: "/dashboard/usage?tab=errors", title: "Usage: Errors", keywords: "usage errors fehler error log", icon: "error" },
  { key: "combos-rules", href: "/dashboard/combos?tab=rules", title: "Model rules", keywords: "model rules combos routing regeln model rules", icon: "rule" },
  { key: "combos-adapters", href: "/dashboard/combos?tab=adapters", title: "Images and audio", keywords: "images audio adapters vision pdf combo bilder audio", icon: "perm_media" },
];

export function buildTabEntries(role) {
  const admin = role === "admin";
  const canBrowse = admin || role === "operator";
  if (!canBrowse) return [];
  return TAB_ENTRIES.filter((tab) => admin || tab.href.startsWith("/dashboard/usage?") || tab.href.startsWith("/dashboard/combos?")).map((tab) => ({
    id: `tab:${tab.key}`,
    group: "Pages",
    title: tab.title,
    subtitle: "Tab",
    icon: tab.icon,
    keywords: [tab.keywords, tab.href].join(" "),
    priority: 3,
    dedupeByPlace: true,
    run: { type: "href", href: tab.href },
  }));
}

export function buildActions({ role, bugUrl, repoUrl }) {
  const actionPriority = 6;
  const admin = role === "admin";
  const canBrowse = admin || role === "operator";
  const items = [];
  if (admin) {
    items.push({
      id: "action:create-key",
      action: true,
      group: "Actions",
      title: "Create API key",
      subtitle: "Open the API keys page",
      icon: "key",
      keywords: "create key api endpoint new key erstellen schlüssel neu",
      priority: 6,
      run: { type: "href", href: "/dashboard/endpoint" },
    });
  }
  if (canBrowse) {
    items.push({
      id: "action:add-provider",
      action: true,
      group: "Actions",
      title: "Add provider",
      subtitle: "Connect a new provider account",
      icon: "add",
      keywords: "add provider new provider connect account anbieter hinzufügen verbinden konto",
      priority: 6,
      run: { type: "href", href: "/dashboard/providers" },
    });
  }
  if (admin) {
    items.push({
      id: "action:create-combo",
      action: true,
      group: "Actions",
      title: "Create combo",
      subtitle: "Open the Combos page",
      icon: "layers",
      keywords: "create combo new combo fallback erstellen kombi neu",
      priority: 6,
      run: { type: "href", href: "/dashboard/combos" },
    });
  }
  items.push({
    id: "action:theme",
    action: true,
    group: "Actions",
    title: "Toggle theme",
    subtitle: "Switch between dark and light",
    icon: "contrast",
    keywords: "theme dark light mode appearance dunkel hell design farbschema umschalten",
    priority: 6,
    run: { type: "theme" },
  });
  if (bugUrl) {
    items.push({
      id: "action:report-bug",
      action: true,
      dedupeByPlace: true,
      group: "Actions",
      title: "Report a bug",
      subtitle: "Open a GitHub issue",
      icon: "bug_report",
      keywords: "bug report issue github fehler melden problem",
      priority: 6,
      run: { type: "external", url: bugUrl },
    });
  }
  if (admin) {
    items.push({
      id: "action:whats-new",
      action: true,
      dedupeByPlace: true,
      group: "Actions",
      title: "What's new",
      subtitle: "Changes in the latest releases",
      icon: "new_releases",
      keywords: "what is new whats new changelog release notes neuigkeiten änderungen updates",
      priority: 6,
      run: { type: "href", href: "/dashboard/profile?section=about#whats-new" },
    });
  }
  if (repoUrl) {
    items.push({
      id: "action:github",
      action: true,
      dedupeByPlace: true,
      group: "Actions",
      title: "Open GitHub",
      subtitle: "Source code on GitHub",
      icon: "code",
      keywords: "github source code repo repository quellcode open",
      priority: 6,
      run: { type: "external", url: repoUrl },
    });
  }
  items.push({
    id: "action:logout",
    action: true,
    group: "Actions",
    title: "Log out",
    subtitle: "Sign out of the dashboard",
    icon: "logout",
    keywords: "logout sign out log out exit abmelden ausloggen",
    priority: 6,
    run: { type: "logout" },
  });
  return items;
}

function modelNames(combo) {
  const names = [];
  const push = (value) => {
    if (!value) return;
    if (typeof value === "string") names.push(value);
    else if (typeof value === "object") {
      if (value.model) push(value.model);
      if (value.id) push(value.id);
    }
  };
  for (const model of combo?.models || []) push(model);
  for (const step of combo?.steps || []) push(step);
  return names;
}

export function buildDynamicEntries({ role, providersData, combosData, nodesData, keysData }) {
  const admin = role === "admin";
  const canBrowse = admin || role === "operator";
  const out = [];
  if (canBrowse) {
    const nodeNames = new Map((nodesData?.nodes || []).map((node) => [node.id, node.name]));
    const seenLimits = new Set();
    for (const connection of providersData?.connections || []) {
      const provider = connection?.provider;
      if (!provider) continue;
      const name = connection?.name || provider;
      const providerName = nodeNames.get(provider) || AI_PROVIDERS[provider]?.name || provider;
      out.push({
        id: `provider:${connection.id || `${provider}-${name}`}`,
        group: "Providers",
        title: name,
        subtitle: providerName,
        icon: "dns",
        providerId: provider,
        keywords: [provider, providerName, "provider", "connection", "account", "anbieter", "konto", "verbindung"].join(" "),
        priority: 2,
        run: { type: "href", href: `/dashboard/providers/${encodeURIComponent(provider)}` },
      });
      if (!seenLimits.has(provider)) {
        seenLimits.add(provider);
        out.push(limitsEntry(provider, providerName));
      }
    }
    for (const provider of Object.keys(AI_PROVIDERS)) {
      if (seenLimits.has(provider) || AI_PROVIDERS[provider]?.hidden) continue;
      const providerName = AI_PROVIDERS[provider]?.name || provider;
      out.push({
        id: `catalog:${provider}`,
        group: "Providers",
        title: providerName,
        subtitle: "Not connected",
        icon: "dns",
        providerId: provider,
        keywords: [provider, "provider", "add", "connect", "anbieter", "hinzufügen", "verbinden"].join(" "),
        priority: 0,
        run: { type: "href", href: `/dashboard/providers/${encodeURIComponent(provider)}` },
      });
    }
    for (const combo of combosData?.combos || []) {
      if (!combo?.name) continue;
      const models = modelNames(combo);
      out.push({
        id: `combo:${combo.id || combo.name}`,
        group: "Combos",
        title: combo.name,
        subtitle: models.length === 1 ? "1 model" : `${models.length} models`,
        icon: "layers",
        keywords: [combo.name, "combo", "fallback", "kombi", ...models].join(" "),
        priority: 2,
        run: { type: "href", href: admin ? `/dashboard/combos?q=${encodeURIComponent(combo.name)}` : "/dashboard/combos" },
      });
    }
  }
  if (admin || role === "user") {
    const href = admin ? "/dashboard/endpoint" : "/dashboard/account";
    for (const key of keysData?.keys || []) {
      if (!key?.name) continue;
      out.push({
        id: `apikey:${key.id || key.name}`,
        group: "API keys",
        title: key.name,
        subtitle: admin ? "API key" : "My API key",
        icon: "vpn_key",
        keywords: [key.name, "api key", "key", "schlüssel", "token"].join(" "),
        priority: 2,
        run: { type: "href", href },
      });
    }
  }
  return out;
}

function limitsEntry(provider, providerName) {
  return {
    id: `limits:${provider}`,
    group: "Providers",
    title: `Limits of ${providerName}`,
    subtitle: "Remaining limits",
    icon: "data_usage",
    providerId: provider,
    keywords: [provider, providerName, "limits", "limit", "remaining", "quota", "kontingent", "guthaben"].join(" "),
    priority: 1,
    run: { type: "href", href: `/dashboard/limits?provider=${encodeURIComponent(provider)}` },
  };
}
