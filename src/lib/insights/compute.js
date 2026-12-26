// Pure savings math for the Insights page. No DB access here: callers pass
// usage rows and a pricing resolver, which keeps this testable and keeps a
// single source of truth for prices (open-sse/providers/pricing.js via the
// pricing repo, including user overrides).
//
// Conventions follow calculateCostFromTokens(): prompt_tokens is
// cache-inclusive, cached_tokens and cache_creation_input_tokens are subsets.

import { RTK_BYTES_PER_TOKEN } from "open-sse/handlers/chatCore/savingsContext.js";
import { effectiveRates } from "open-sse/providers/peakPricing.js";
import { FAST_PRICE_FACTOR } from "open-sse/providers/pricing.js";

const PER_M = 1_000_000;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Split a usage row's tokens into the four billable buckets. */
export function tokenBuckets(tokens) {
  const t = tokens || {};
  const prompt = num(t.prompt_tokens ?? t.input_tokens);
  const cacheRead = num(t.cached_tokens ?? t.cache_read_input_tokens);
  const cacheWrite = num(t.cache_creation_input_tokens);
  const output = num(t.completion_tokens ?? t.output_tokens);
  const uncached = Math.max(0, prompt - cacheRead - cacheWrite);
  return { prompt, cacheRead, cacheWrite, uncached, output };
}

function rate(pricing, key, fallbackKey) {
  if (!pricing) return 0;
  const v = pricing[key];
  if (Number.isFinite(v)) return v;
  return Number.isFinite(pricing[fallbackKey]) ? pricing[fallbackKey] : 0;
}

/** What the request actually cost at list price. */
export function actualCost(b, pricing) {
  if (!pricing) return 0;
  return (
    (b.uncached * rate(pricing, "input")) +
    (b.cacheRead * rate(pricing, "cached", "input")) +
    (b.cacheWrite * rate(pricing, "cache_creation", "input")) +
    (b.output * rate(pricing, "output"))
  ) / PER_M;
}

/**
 * Savings attributed to prompt caching: every cached token would otherwise
 * have been billed at the full input rate. Cache writes cost MORE than plain
 * input (1.25x), so their premium is subtracted - this is the net effect.
 */
export function cacheSavings(b, pricing) {
  if (!pricing) return 0;
  const input = rate(pricing, "input");
  const readGain = b.cacheRead * (input - rate(pricing, "cached", "input"));
  const writeCost = b.cacheWrite * (rate(pricing, "cache_creation", "input") - input);
  return (readGain - writeCost) / PER_M;
}

/**
 * Savings from a rewrite rule: the same tokens priced at the model that was
 * requested vs. the model that served. Negative when a rule routed onto a
 * more expensive model - reported as-is, never clamped.
 */
export function rewriteSavings(b, requestedPricing, routedPricing) {
  if (!requestedPricing || !routedPricing) return 0;
  return actualCost(b, requestedPricing) - actualCost(b, routedPricing);
}

/**
 * Token savers that shrink the prompt (RTK, Headroom). The removed tokens
 * would have been billed once at the input rate. RTK reports bytes, so its
 * value is an estimate and flagged as such.
 */
export function compressionSavings(savings, pricing) {
  if (!savings || !pricing) return { rtk: 0, headroom: 0, rtkTokensEst: 0, headroomTokens: 0 };
  const input = rate(pricing, "input");
  const rtkTokensEst = savings.rtkTokensEst ?? Math.round(num(savings.rtkBytesSaved) / RTK_BYTES_PER_TOKEN);
  const headroomTokens = num(savings.headroomTokensSaved);
  return {
    rtk: (rtkTokensEst * input) / PER_M,
    headroom: (headroomTokens * input) / PER_M,
    rtkTokensEst,
    headroomTokens,
  };
}

function ratesForContext(pricing, atMs, context) {
  const rates = effectiveRates(pricing, atMs);
  if (!rates?.long_context || context <= rates.long_context.threshold) return rates;
  return { ...rates, ...rates.long_context };
}

function emptyTotals() {
  return {
    requests: 0,
    tokens: { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    cost: { actual: 0, withoutSavers: 0 },
    saved: { cache: 0, rewrite: 0, rtk: 0, headroom: 0, total: 0 },
    estimates: { rtkTokens: 0, headroomTokens: 0 },
    savers: {},
    unpriced: 0,
  };
}

function addInto(t, b, parts, savers, requests) {
  t.requests += requests;
  t.tokens.uncached += b.uncached;
  t.tokens.cacheRead += b.cacheRead;
  t.tokens.cacheWrite += b.cacheWrite;
  t.tokens.output += b.output;
  t.cost.actual += parts.actual;
  t.saved.cache += parts.cache;
  t.saved.rewrite += parts.rewrite;
  t.saved.rtk += parts.rtk;
  t.saved.headroom += parts.headroom;
  t.estimates.rtkTokens += parts.rtkTokensEst;
  t.estimates.headroomTokens += parts.headroomTokens;
  for (const s of savers) t.savers[s] = (t.savers[s] || 0) + requests;
}

function finish(t) {
  t.saved.total = t.saved.cache + t.saved.rewrite + t.saved.rtk + t.saved.headroom;
  t.cost.withoutSavers = t.cost.actual + t.saved.total;
  const promptTotal = t.tokens.uncached + t.tokens.cacheRead + t.tokens.cacheWrite;
  t.cacheHitRate = promptTotal > 0 ? t.tokens.cacheRead / promptTotal : 0;
  return t;
}

function bucketKeyFor(timestamp, bucket) {
  const ts = String(timestamp || "");
  if (bucket === "hour") return ts.slice(0, 13) + ":00";
  return ts.slice(0, 10);
}

/**
 * Aggregate usage rows into totals, a time series and breakdowns.
 *
 * A row is one request, or a group of requests that share every field: then
 * `requests` is the group size, `buckets` replaces `tokens` with the summed
 * split and `lastAt` is the newest timestamp. All cost math is linear.
 * Fast mode (`speed` or `tokens.speed`) scales every amount of a row, so a group
 * must not mix speeds or context price bands.
 * Time-of-day prices use `at` (ms) or else `timestamp`, so a group must not
 * span a rate change.
 *
 * @param {Array} rows   { timestamp, provider, model, connectionId, apiKey, endpoint, status, speed, tokens, meta }
 * @param {Function} priceFor  (provider, model) => pricing | null
 * @param {object} opts  { bucket: "day" | "hour" }
 */
export function aggregateInsights(rows, priceFor, opts = {}) {
  const bucket = opts.bucket === "hour" ? "hour" : "day";
  const totals = emptyTotals();
  const series = new Map();
  const byModel = new Map();
  const byEndpoint = new Map();
  const rewrites = new Map();
  const rules = new Map();
  const priceCache = new Map();

  const price = (provider, model) => {
    const k = `${provider || ""}|${model || ""}`;
    if (!priceCache.has(k)) priceCache.set(k, model ? priceFor(provider, model) : null);
    return priceCache.get(k);
  };

  for (const row of rows || []) {
    const meta = row.meta || {};
    const requests = row.requests || 1;
    const b = row.buckets || tokenBuckets(row.tokens);
    const atMs = row.at ?? Date.parse(row.timestamp);
    const context = row.contextFloor ?? b.prompt ?? 0;
    const routed = ratesForContext(price(row.provider, row.model), atMs, context);
    if (!routed) totals.unpriced += requests;

    const requested = meta.requestedModel ? bareModel(meta.requestedModel) : null;
    const rule = meta.savings?.rule || null;
    const isRewrite = !!(requested && meta.routedModel && requested !== meta.routedModel);
    // Only a user rule counts as a saving decision. Older rows rewritten by the
    // built-in remap (e.g. claude-opus-5-5 served as claude-opus-5) and combo
    // names stay visible in the audit, but are not credited or debited here.
    const ruleRewrite = !!(rule && isRewrite);
    const requestedPricing = ruleRewrite ? ratesForContext(price(row.provider, requested), atMs, context) : null;

    const comp = compressionSavings(meta.savings, routed);
    const factor = (row.speed ?? row.tokens?.speed) === "fast" ? FAST_PRICE_FACTOR : 1;
    const parts = {
      actual: actualCost(b, routed) * factor,
      cache: cacheSavings(b, routed) * factor,
      rewrite: ruleRewrite ? rewriteSavings(b, requestedPricing, routed) * factor : 0,
      rtk: comp.rtk * factor,
      headroom: comp.headroom * factor,
      rtkTokensEst: comp.rtkTokensEst,
      headroomTokens: comp.headroomTokens,
    };
    const savers = Array.isArray(meta.savings?.savers) ? meta.savings.savers : [];

    addInto(totals, b, parts, savers, requests);

    const key = bucketKeyFor(row.timestamp, bucket);
    if (!series.has(key)) series.set(key, emptyTotals());
    addInto(series.get(key), b, parts, savers, requests);

    const mk = row.model || "unknown";
    if (!byModel.has(mk)) byModel.set(mk, emptyTotals());
    addInto(byModel.get(mk), b, parts, savers, requests);

    const ek = endpointLabel(row.endpoint);
    if (!byEndpoint.has(ek)) byEndpoint.set(ek, emptyTotals());
    addInto(byEndpoint.get(ek), b, parts, savers, requests);

    if (meta.requestedModel) {
      const rk = `${meta.requestedModel}\u0000${meta.routedModel || row.model || ""}`;
      const cur = rewrites.get(rk) || {
        requested: meta.requestedModel,
        routed: meta.routedModel || row.model || null,
        rewritten: isRewrite,
        rule,
        source: !isRewrite ? "direct" : rule ? "rule" : looksLikeModelId(requested) ? "built-in" : "combo",
        requests: 0,
        saved: 0,
      };
      cur.requests += requests;
      cur.saved += parts.rewrite;
      if (rule && !cur.rule) cur.rule = rule;
      rewrites.set(rk, cur);
    }

    if (rule) {
      const cur = rules.get(rule) || { rule, requests: 0, saved: 0, lastUsed: null };
      cur.requests += requests;
      cur.saved += parts.rewrite;
      const lastAt = row.lastAt || row.timestamp;
      if (!cur.lastUsed || String(lastAt) > cur.lastUsed) cur.lastUsed = lastAt;
      rules.set(rule, cur);
    }
  }

  const mapOut = (m) => [...m.entries()].map(([key, t]) => ({ key, ...finish(t) }));

  return {
    totals: finish(totals),
    series: mapOut(series).sort((a, b) => a.key.localeCompare(b.key)),
    byModel: mapOut(byModel).sort((a, b) => b.cost.actual - a.cost.actual),
    byEndpoint: mapOut(byEndpoint).sort((a, b) => b.requests - a.requests),
    rewrites: [...rewrites.values()].sort((a, b) => b.requests - a.requests),
    rules: [...rules.values()].sort((a, b) => b.requests - a.requests),
  };
}

// A combo or alias name ("coding-claude", "free") is not a model id: those
// resolve to a list of members by design, so a different served model is not
// a rewrite in the sense of the audit. Real ids carry a vendor family prefix.
function looksLikeModelId(name) {
  return /^(claude|gpt|gemini|grok|kimi|o\d|deepseek|qwen|glm|mistral|llama)[-.\d]/i.test(String(name || ""));
}

/** "cc/claude-opus-5(high)" -> "claude-opus-5" */
export function bareModel(name) {
  let s = String(name || "").trim();
  const paren = s.match(/^(.*)\([^()]+\)\s*$/);
  if (paren) s = paren[1].trim();
  const slash = s.lastIndexOf("/");
  return slash >= 0 ? s.slice(slash + 1) : s;
}

function endpointLabel(endpoint) {
  const e = String(endpoint || "").trim();
  if (!e) return "unknown";
  if (e.includes("chat/completions")) return "/v1/chat/completions";
  if (e.includes("responses")) return "/v1/responses";
  if (e.includes("messages")) return "/v1/messages";
  return e;
}
