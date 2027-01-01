// Single source for sidebar entries, header titles and the command palette.

// The sidebar lists the entries without `parent`. Entries with a `parent` are
// tabs of that entry in the header, `tab` names the first tab of a section.
export const NAV_GROUPS = [
  {
    id: "main",
    label: null,
    adminOnly: true,
    items: [
      { href: "/dashboard", label: "Overview", icon: "dashboard", exact: true, keywords: ["home", "start", "status", "attention", "agents"] },
      { href: "/dashboard/live", label: "Live", icon: "monitoring", tab: "Activity", keywords: ["throughput", "requests", "realtime", "latency"] },
      { href: "/dashboard/sessions", parent: "/dashboard/live", label: "Sessions", icon: "forum", keywords: ["conversations", "chats", "messages", "agents"] },
      { href: "/dashboard/probes", parent: "/dashboard/live", label: "Speed tests", icon: "speed", keywords: ["probes", "speed", "latency", "benchmark", "tok/s"] },
      { href: "/dashboard/usage", label: "Usage", icon: "bar_chart", keywords: ["tokens", "cost", "spend", "requests", "errors", "savings"] },
      { href: "/dashboard/limits", label: "Limits", icon: "data_usage", tab: "Remaining", keywords: ["quota", "plan", "agent slots", "weekly"] },
      { href: "/dashboard/events", parent: "/dashboard/limits", label: "History", icon: "history", keywords: ["events", "resets", "free models", "reset", "weekly", "tokens", "claude", "codex"] },
    ],
  },
  {
    id: "routing",
    label: "Routing",
    adminOnly: true,
    items: [
      { href: "/dashboard/combos", label: "Combos", icon: "layers", keywords: ["fallback", "models", "routing", "auto spread", "rules"] },
      { href: "/dashboard/providers", label: "Providers", icon: "dns", tab: "Accounts", keywords: ["connections", "accounts", "models", "agent limit", "api key"] },
      { href: "/dashboard/media-providers", parent: "/dashboard/providers", label: "Media", icon: "perm_media", keywords: ["embedding", "image", "video", "tts", "stt", "web search", "web fetch", "music"] },
      { href: "/dashboard/proxy-pools", parent: "/dashboard/providers", label: "Proxies", icon: "lan", keywords: ["proxy", "proxy pools", "egress"] },
      { href: "/dashboard/models", label: "Models", icon: "deployed_code", tab: "Catalog", keywords: ["model id", "copy", "new releases", "pinned", "catalog", "context", "price"] },
      { href: "/dashboard/models/free", parent: "/dashboard/models", label: "Free models", icon: "redeem", keywords: ["free", "openrouter", "opencode", "zero cost", "gratis"] },
      { href: "/dashboard/settings/pricing", parent: "/dashboard/models", label: "Pricing", icon: "sell", keywords: ["cost", "model prices", "pricing"] },
    ],
  },
  {
    id: "clients",
    label: "Clients",
    adminOnly: true,
    items: [
      { href: "/dashboard/endpoint", label: "API keys", icon: "vpn_key", tab: "Keys and URL", keywords: ["endpoint", "api", "base url", "keys", "tunnel", "share"] },
      { href: "/dashboard/access", parent: "/dashboard/endpoint", label: "People and spend", icon: "group", keywords: ["access", "users", "accounts", "keys", "spend limits"] },
      { href: "/dashboard/cli-tools", label: "Connect a tool", icon: "extension", keywords: ["cli tools", "claude code", "codex", "cursor", "opencode", "setup"] },
      { href: "/dashboard/token-saver", label: "Token Saver", icon: "savings", keywords: ["compress", "compression", "tokens", "savings", "hybrid cls", "inference memory"] },
    ],
  },
  {
    id: "system",
    label: "System",
    adminOnly: true,
    items: [
      { href: "/dashboard/console-log", label: "Console", icon: "terminal", tab: "Log", keywords: ["logs", "console log", "server output"] },
      { href: "/dashboard/translator", parent: "/dashboard/console-log", label: "Translator", icon: "translate", adminOnly: false, feature: "translator", keywords: ["translate", "formats", "debug"] },
      { href: "/dashboard/profile", label: "Settings", icon: "settings", keywords: ["preferences", "profile", "security", "backup", "shutdown", "notifications", "discord"] },
    ],
  },
  {
    id: "account",
    label: null,
    adminOnly: false,
    hidden: true,
    items: [
      { href: "/dashboard/account", label: "My account", icon: "person", keywords: ["profile", "api keys", "password", "spend"] },
    ],
  },
];

export const ACCOUNT_HREF = "/dashboard/account";

export const NAV_PAGES = [
  { prefix: "/dashboard/media-providers/web", title: "Web", icon: "travel_explore", description: "Web search and fetch providers" },
  { prefix: "/dashboard/media-providers/embedding", title: "Embedding", icon: "data_array", description: "Manage your Embedding providers" },
  { prefix: "/dashboard/media-providers/image", title: "Text to image", icon: "brush", description: "Manage your Text to image providers" },
  { prefix: "/dashboard/media-providers/imageToText", title: "Image to text", icon: "image_search", description: "Manage your Image to text providers" },
  { prefix: "/dashboard/media-providers/tts", title: "Text to speech", icon: "record_voice_over", description: "Manage your Text to speech providers" },
  { prefix: "/dashboard/media-providers/stt", title: "Speech to text", icon: "mic", description: "Manage your Speech to text providers" },
  { prefix: "/dashboard/media-providers/video", title: "Video", icon: "movie", description: "Manage your Video providers" },
  { prefix: "/dashboard/media-providers/music", title: "Music", icon: "music_note", description: "Manage your Music providers" },
  { prefix: "/dashboard/media-providers/systemone", title: "System One", icon: "psychology", description: "Manage your System One providers" },
  { prefix: "/dashboard/quota", title: "Quota Tracker", icon: "data_usage", description: "Track and manage your API quota limits" },
  { prefix: "/dashboard/mitm", title: "MITM Proxy", icon: "security", description: "Intercept CLI tool traffic and route through 420router" },
  { prefix: "/dashboard/insights", title: "Insights", icon: "insights", description: "What the token savers and routing rules actually save" },
  { prefix: "/dashboard/pxpipe", title: "PXPIPE", icon: "image", description: "Prompt compression pipeline stats and logs" },
];

const OPERATOR_HREFS = ["/dashboard/usage", "/dashboard/combos", "/dashboard/providers", "/dashboard/limits", ACCOUNT_HREF];

export function isNavItemVisible(item, role, features = {}) {
  if (!item) return false;
  if (role === "operator") return OPERATOR_HREFS.includes(item.href);
  if (item.adminOnly && role !== "admin") return false;
  if (item.feature && !features[item.feature]) return false;
  return true;
}

export function getNavItems(role, features = {}) {
  const admin = role === "admin";
  const operator = role === "operator";
  const out = [];
  for (const group of NAV_GROUPS) {
    if (group.adminOnly && !admin && !operator) continue;
    for (const item of group.items) {
      if (!isNavItemVisible(item, role, features)) continue;
      out.push({ ...item, group: group.id, groupLabel: group.label });
    }
  }
  return out;
}

export function findNavItem(href, role, features = {}) {
  return getNavItems(role, features).find((item) => item.href === href) || null;
}

const matchesPath = (pathname, href) => pathname === href || pathname.startsWith(`${href}/`);

/** Header tabs of the section a page belongs to. Empty when the section is a single page. */
export function getSectionTabs(pathname, role, features = {}) {
  const items = getNavItems(role, features);
  const current = items
    .filter((item) => (item.exact ? pathname === item.href : matchesPath(pathname || "", item.href)))
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (!current) return [];
  const rootHref = current.parent || current.href;
  const tabs = items.filter((item) => item.href === rootHref || item.parent === rootHref);
  if (tabs.length < 2) return [];
  return tabs.map((item) => ({
    href: item.href,
    icon: item.icon,
    label: item.href === rootHref ? item.tab || item.label : item.label,
    active: item.href === current.href,
  }));
}

/** Sidebar entry that is open: the page itself or the section it is a tab of. */
export function isSectionActive(pathname, item) {
  if (!pathname || !item?.href) return false;
  if (item.exact) return isNavActive(pathname, item);
  const all = NAV_GROUPS.flatMap((group) => group.items);
  const current = all
    .filter((other) => !other.exact && matchesPath(pathname, other.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return Boolean(current) && (current.href === item.href || current.parent === item.href);
}

export function isNavActive(pathname, item) {
  if (!pathname || !item?.href) return false;
  if (item.exact) return pathname === item.href || pathname === `${item.href}/`;
  if (item.href === "/dashboard/endpoint") return pathname === "/dashboard/endpoint" || pathname.startsWith("/dashboard/endpoint/");
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function getPageInfo(pathname, { role = "admin", features = {}, providerName } = {}) {
  const empty = { title: "", icon: "", description: "", breadcrumbs: [] };
  if (!pathname) return empty;

  const mediaDetail = pathname.match(/^\/dashboard\/media-providers\/([^/]+)\/([^/]+)$/);
  if (mediaDetail) {
    const kindId = mediaDetail[1];
    const providerId = mediaDetail[2];
    const page = NAV_PAGES.find((p) => p.prefix === `/dashboard/media-providers/${kindId}`);
    const label = page?.title || kindId;
    const name = providerName?.(providerId) || providerId;
    return {
      title: name,
      icon: page?.icon || "perm_media",
      description: page?.description || "",
      breadcrumbs: [
        { label: "Media", href: "/dashboard/media-providers" },
        { label, href: `/dashboard/media-providers/${kindId}` },
        { label: name },
      ],
    };
  }

  const page = NAV_PAGES.find((p) => pathname === p.prefix || pathname.startsWith(`${p.prefix}/`));
  if (page) {
    const item = getNavItems(role, features).find((i) => i.href === page.prefix);
    return { title: page.title, icon: page.icon, description: page.description, breadcrumbs: [], nav: item || null };
  }

  if (pathname === "/dashboard/media-providers" || pathname.startsWith("/dashboard/media-providers/")) {
    const item = getNavItems(role, features).find((i) => i.href === "/dashboard/media-providers");
    return {
      title: "Media",
      icon: "perm_media",
      description: "Embedding, image, video, speech and web providers",
      breadcrumbs: [],
      nav: item || null,
    };
  }

  const detail = pathname.match(/^\/dashboard\/providers\/([^/]+)\/?$/);
  if (detail) {
    const providerId = decodeURIComponent(detail[1]);
    const name = providerName?.(providerId) || providerId;
    return {
      title: name,
      icon: "dns",
      description: "",
      breadcrumbs: [
        { label: "Providers", href: "/dashboard/providers" },
        { label: name, providerId },
      ],
    };
  }

  const item = getNavItems(role, features).find((i) => isNavActive(pathname, i));
  if (!item) return empty;
  return { title: item.label, icon: item.icon, description: "", breadcrumbs: [] };
}

export function matchNavSearch(item, query) {
  const tokens = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const haystack = [item.label, item.href, item.groupLabel || "", ...(item.keywords || [])].join(" ").toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}
