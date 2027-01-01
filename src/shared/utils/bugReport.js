import { GITHUB_CONFIG } from "@/shared/constants/config";

const ISSUE_BASE = `${GITHUB_CONFIG.issuesUrl}/new`;

export function displayVersion(version) {
  const clean = String(version || "").trim().replace(/^v+/i, "");
  return clean ? `v${clean}` : "";
}

export function browserLabel(userAgent) {
  const ua = String(userAgent || "");
  if (!ua) return "";
  const engines = [
    { name: "Edge", pattern: /Edg(?:e|A|iOS)?\/([\d]+)/ },
    { name: "Opera", pattern: /OPR\/([\d]+)/ },
    { name: "Chrome", pattern: /(?:Chrome|CriOS)\/([\d]+)/ },
    { name: "Firefox", pattern: /(?:Firefox|FxiOS)\/([\d]+)/ },
    { name: "Safari", pattern: /Version\/([\d]+).*Safari/ },
  ];
  const platform = /Windows/i.test(ua)
    ? "Windows"
    : /Android/i.test(ua)
      ? "Android"
      : /iPhone|iPad|iPod/i.test(ua)
        ? "iOS"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "macOS"
          : /CrOS/i.test(ua)
            ? "ChromeOS"
            : /Linux/i.test(ua)
              ? "Linux"
              : "";
  for (const { name, pattern } of engines) {
    const match = ua.match(pattern);
    if (match) return platform ? `${name} ${match[1]} on ${platform}` : `${name} ${match[1]}`;
  }
  return platform;
}

const LOOKS_LIKE_ID = /[0-9a-f]{8}|^\d+$/i;

export function pagePath(page) {
  const raw = String(page || "").split(/[?#]/)[0].trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "";
  const segments = raw
    .split("/")
    .filter(Boolean)
    .map((segment) => (LOOKS_LIKE_ID.test(segment) ? ":id" : segment.replace(/[^A-Za-z0-9_-]/g, "")))
    .filter(Boolean);
  return segments.length ? `/${segments.join("/")}` : "";
}

function bugBody({ version, browser, page }) {
  const facts = [["Version", version], ["Browser", browser], ["Page", page]].filter(([, value]) => value);
  return [
    ...facts.map(([name, value]) => `**${name}:** ${value}`),
    "",
    "**What happened**",
    "",
    "**What did you expect**",
    "",
    "**Steps to reproduce**",
    "1. ",
    "",
    "Please remove API keys, tokens and account names before posting.",
  ].join("\n");
}

export function bugReportUrl({ version, page, userAgent } = {}) {
  const params = new URLSearchParams();
  params.set("template", "bug_report.yml");
  if (version) params.set("version", displayVersion(version));
  const browser = browserLabel(userAgent);
  if (browser) params.set("browser", browser);
  const pathOnly = pagePath(page);
  if (pathOnly) params.set("page", pathOnly);
  params.set("title", "[Bug] ");
  params.set("body", bugBody({ version: displayVersion(version), browser, page: pathOnly }));
  return `${ISSUE_BASE}?${params.toString()}`;
}

export function featureRequestUrl() {
  return `${GITHUB_CONFIG.issuesUrl}/new?template=feature_request.yml`;
}
