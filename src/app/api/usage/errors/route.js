import { NextResponse } from "next/server";
import { requireUsageViewer } from "@/lib/auth/currentUser";
import { getAdapter } from "@/lib/db/driver.js";
import { loadDisplayNames } from "@/lib/overview/names.js";
import { buildErrorReport, ERROR_PAGE_SIZES, ERROR_PERIODS } from "@/lib/overview/errors.js";

export const dynamic = "force-dynamic";

const CACHE_MS = 10 * 1000;
const CACHE_MAX_ENTRIES = 50;
const cache = new Map();

const fail = (message, status) => NextResponse.json({ success: false, data: null, message }, { status });

function parseQuery(params) {
  const text = (name) => (params.get(name) || "").trim() || null;
  const integer = (name, fallback) => (text(name) === null ? fallback : Number(text(name)));
  const query = {
    period: text("period") || "24h",
    provider: text("provider"),
    connectionId: text("connectionId"),
    model: text("model"),
    status: integer("status", null),
    page: integer("page", 1),
    pageSize: integer("pageSize", ERROR_PAGE_SIZES[0]),
  };
  if (!Object.hasOwn(ERROR_PERIODS, query.period)) return { error: "Invalid period" };
  if (query.status !== null && !(Number.isInteger(query.status) && query.status >= 100 && query.status <= 599)) return { error: "Invalid status" };
  if (!Number.isInteger(query.page) || query.page < 1) return { error: "Invalid page" };
  if (!ERROR_PAGE_SIZES.includes(query.pageSize)) return { error: "Invalid pageSize" };
  return { query };
}

export async function GET(request) {
  if (!(await requireUsageViewer())) return fail("Forbidden", 403);
  const { query, error } = parseQuery(new URL(request.url).searchParams);
  if (error) return fail(error, 400);
  try {
    const cacheKey = JSON.stringify(query);
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_MS) return NextResponse.json({ success: true, data: hit.data, message: "" });
    const [db, names] = await Promise.all([getAdapter(), loadDisplayNames()]);
    const data = buildErrorReport(db, query, names);
    cache.delete(cacheKey);
    cache.set(cacheKey, { at: Date.now(), data });
    if (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
    return NextResponse.json({ success: true, data, message: "" });
  } catch (err) {
    console.error("[usage/errors] failed:", err);
    return fail("Failed to load failed attempts", 500);
  }
}
