import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { ensureSessionStore } from "@/lib/db/repos/sessionsRepo.js";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo.js";
import { getProviderNodes } from "@/lib/db/repos/nodesRepo.js";
import { getProviderByAlias, AI_PROVIDERS } from "@/shared/constants/providers";
import { listSessions, getSession, listInstructions, drainStatus, summarizeTimings } from "open-sse/services/liveSessions.js";
import { getRouterHealth } from "open-sse/services/routerHealth.js";
import { getPricingForModel, calculateCostFromTokens, assumedOneHourWrites } from "open-sse/providers/pricing.js";

export const dynamic = "force-dynamic";

// Sessions only keep token totals, so time-of-day rates follow the latest request.
function costOf(s) {
  const pricing = getPricingForModel(s.provider, s.model);
  if (!pricing) return null;
  const cost = ({ prompt, read, write, out, speed }) => calculateCostFromTokens({
    prompt_tokens: prompt,
    cached_tokens: read,
    cache_creation_input_tokens: write,
    cache_creation_1h_input_tokens: assumedOneHourWrites(s.provider, write),
    completion_tokens: out,
    speed,
  }, pricing, s.lastSeenAt);
  const total = cost({ prompt: s.promptTokens, read: s.cacheReadTokens, write: s.cacheWriteTokens, out: s.outputTokens });
  // The totals include the fast requests at the standard price: add the difference.
  return s.fastTokens ? total + cost({ ...s.fastTokens, speed: "fast" }) - cost(s.fastTokens) : total;
}

// Every open sessions tab polls this every 5 s and seven days hold tens of
// thousands of sessions. So the list is built once per CACHE_MS and shared
// across tabs, filtering and sorting happen here, and only the visible page is
// expanded and sent.
const CACHE_MS = { active: 2000, all: 15 * 1000 };
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 200;
const MAX_MIN_MESSAGES = 1000;
const LARGE_CONTEXT_TOKENS = 400000;
const NO_KEY = "none";
const SEARCH_FIELDS = ["apiKeyName", "model", "clientTool", "id"];
const BROADCAST = "*";
const HOUR_MS = 60 * 60 * 1000;

const SORT_VALUES = {
  lastSeen: (s) => s.lastSeenAt,
  context: (s) => s.contextTokens || 0,
  cost: (s) => costOf(s) || 0,
  rewrites: (s) => s.rewrites || 0,
  requests: (s) => s.requests || 0,
  ttft: (s) => summarizeTimings(s.timings).ttftP50 || 0,
};
const SHORT_CONNECTION_ID_LENGTH = 8;
const cache = (globalThis.__sessionsRouteCache ??= new Map());

function accountsOf(s, connections, providerNames) {
  let entries = Object.entries(s.connections || {});
  if (!entries.length && s.connectionId) {
    entries = [[s.connectionId, { provider: s.provider, requests: s.requests, lastAt: s.lastSeenAt }]];
  }
  return entries.map(([id, account]) => {
    const connection = connections.get(id);
    const provider = account.provider || connection?.provider;
    return {
      id,
      name: connection?.name || connection?.email || id.slice(0, SHORT_CONNECTION_ID_LENGTH),
      provider: providerNames.get(provider) || (getProviderByAlias(provider) || AI_PROVIDERS[provider])?.name || provider || "Unknown",
      requests: account.requests,
      lastAt: account.lastAt,
      current: id === s.connectionId,
    };
  }).sort((a, b) => b.lastAt - a.lastAt);
}

async function buildList(includeInactive) {
  const [connections, nodes] = await Promise.all([getProviderConnections(), getProviderNodes()]);
  const all = listSessions({ includeInactive });
  const now = Date.now();
  const totals = { sessions: all.length, active: 0, running: 0, largeContext: 0 };
  const keys = new Map();
  const recent = [];
  for (const s of all) {
    keys.set(s.apiKeyId || NO_KEY, s.apiKeyName || "No key");
    if (s.status !== "inactive") {
      totals.active += 1;
      if (s.contextTokens >= LARGE_CONTEXT_TOKENS) totals.largeContext += 1;
    }
    if (s.status === "running") totals.running += 1;
    if (s.lastSeenAt < now - HOUR_MS) continue;
    for (const t of s.timings || []) if (t.at >= now - HOUR_MS) recent.push(t);
  }
  return {
    all,
    byId: new Map(all.map((s) => [s.id, s])),
    totals,
    keys: [...keys].map(([id, name]) => ({ id, name })),
    connections: new Map(connections.map((c) => [c.id, c])),
    providerNames: new Map(nodes.map((n) => [n.id, n.name])),
    lastHour: summarizeTimings(recent),
    sorted: new Map(),
  };
}

async function sharedList(includeInactive) {
  const now = Date.now();
  let entry = cache.get(includeInactive);
  if (!entry || now - entry.at >= CACHE_MS[includeInactive ? "all" : "active"]) {
    entry = { at: now, list: buildList(includeInactive) };
    cache.set(includeInactive, entry);
  }
  try {
    return await entry.list;
  } catch (error) {
    if (cache.get(includeInactive) === entry) cache.delete(includeInactive);
    throw error;
  }
}

function sortedSessions(list, sort) {
  if (!list.sorted.has(sort)) {
    const valueOf = SORT_VALUES[sort];
    const rows = list.all.map((s) => [valueOf(s), s]).sort((a, b) => b[0] - a[0]).map(([, s]) => s);
    list.sorted.set(sort, rows);
  }
  return list.sorted.get(sort);
}

function parseQuery(searchParams) {
  const int = (name, fallback, max) => {
    const n = Number(searchParams.get(name));
    return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
  };
  const sort = searchParams.get("sort");
  return {
    includeInactive: searchParams.get("inactive") === "1",
    runningOnly: searchParams.get("running") === "1",
    minMessages: int("minMessages", 0, MAX_MIN_MESSAGES),
    key: searchParams.get("key") || null,
    search: (searchParams.get("q") || "").trim().toLowerCase(),
    sort: Object.hasOwn(SORT_VALUES, sort || "") ? sort : "lastSeen",
    page: int("page", 1, Number.MAX_SAFE_INTEGER),
    pageSize: int("pageSize", DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
  };
}

function matches(s, { runningOnly, minMessages, key, search }) {
  if (minMessages && (s.messages || 0) < minMessages) return false;
  if (runningOnly && s.status !== "running") return false;
  if (key && (s.apiKeyId || NO_KEY) !== key) return false;
  return !search || SEARCH_FIELDS.some((f) => String(s[f] || "").toLowerCase().includes(search));
}

function serializeSession(s, list) {
  const { clientSessionId, timings, connections, rewriteLog, ...rest } = s;
  return {
    ...rest,
    accounts: accountsOf(s, list.connections, list.providerNames),
    hasClientSessionId: !!clientSessionId,
    cacheHitRate: s.promptTokens > 0 ? s.cacheReadTokens / s.promptTokens : null,
    cost: costOf(s),
    speed: summarizeTimings(timings),
    lastTiming: timings?.length ? timings[timings.length - 1] : null,
  };
}

function targetLabel(instruction, list) {
  if (instruction.target === BROADCAST) return null;
  const s = list.byId.get(instruction.target) || getSession(instruction.target);
  return s ? `${s.apiKeyName || "No key"} · ${s.clientTool || "api"}` : null;
}

// GET /api/sessions?inactive=1&running=1&minMessages=&key=&q=&sort=&page=&pageSize=
export async function GET(request) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, data: null, message: "Forbidden" }, { status: 403 });
  }
  try {
    await ensureSessionStore();
    const query = parseQuery(new URL(request.url).searchParams);
    const list = await sharedList(query.includeInactive);
    const rows = sortedSessions(list, query.sort).filter((s) => matches(s, query));
    const page = Math.min(query.page, Math.max(1, Math.ceil(rows.length / query.pageSize)));
    const start = (page - 1) * query.pageSize;
    return NextResponse.json({
      success: true,
      data: {
        sessions: rows.slice(start, start + query.pageSize).map((s) => serializeSession(s, list)),
        pagination: { page, pageSize: query.pageSize, total: rows.length },
        totals: list.totals,
        keys: list.keys,
        instructions: listInstructions().map((i) => ({ ...i, targetLabel: targetLabel(i, list) })),
        drain: drainStatus(),
        router: { ...getRouterHealth(), lastHour: list.lastHour },
        generatedAt: new Date().toISOString(),
      },
      message: "ok",
    });
  } catch (error) {
    console.error("[sessions] list failed:", error);
    return NextResponse.json({ success: false, data: null, message: "Failed to load sessions" }, { status: 500 });
  }
}
