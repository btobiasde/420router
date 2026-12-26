import { createHash } from "node:crypto";
import { resolveOpenAICompatibleApiType } from "open-sse/services/provider.js";
import { getClsBinding, recordClsMetrics } from "@/lib/db/repos/hybridClsRepo.js";

const MAX_HEADER_BYTES = 2048;
const MAX_MEMORY_BYTES = 2 ** 46;
const MAX_TOKENS = 2 ** 24;
const MAX_DURATION_MS = 86400000;
const REASONS = new Set(["short", "long", "reuse", "warm", "forced", "disabled", "no_context", "spill", "error"]);
const bounded = (n, limit) => Number.isSafeInteger(n) && n >= 0 && n <= limit;
const duration = (n) => Number.isFinite(n) && n >= 0 && n <= MAX_DURATION_MS;
export const validModel = (model) => typeof model === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(model);

export function clsEndpoint(provider, credentials) {
  if (!provider?.startsWith("openai-compatible-") || !credentials?.apiKey || credentials.runtimeTransport?.baseUrl
    || resolveOpenAICompatibleApiType(provider, credentials) !== "chat") return null;
  try {
    const url = new URL(credentials.providerSpecificData.baseUrl);
    if (url.username || url.password || url.search || url.hash || !["http:", "https:"].includes(url.protocol)) return null;
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.href.replace(/\/$/, "");
  } catch { return null; }
}

function memoryFields(value) {
  return bounded(value.sessions, 64) && [value.registerBytes, value.kvBytes, value.adapterBytes].every((n) => bounded(n, MAX_MEMORY_BYTES));
}

export function serviceStatus(data) {
  if (data?.protocol !== 1 || !validModel(data.model) || !memoryFields(data)
    || typeof data.clsSupported !== "boolean" || typeof data.device !== "string" || !/^[a-z0-9:_-]{1,48}$/i.test(data.device)) return null;
  const { protocol, model, device, sessions, registerBytes, kvBytes, adapterBytes, clsSupported } = data;
  return { protocol, model, device, sessions, registerBytes, kvBytes, adapterBytes, clsSupported };
}

export function readClsMetrics(response) {
  if (!response?.ok) return null;
  const header = response.headers?.get?.("x-hybrid-cls-metrics");
  if (!header || header.length > MAX_HEADER_BYTES) return null;
  let m;
  try { m = JSON.parse(header); } catch { return null; }
  if (!REASONS.has(m?.reason) || !["standard_kv", "cls_v2"].includes(m.backend) || !memoryFields(m)
    || ![m.cacheHit, m.diff, m.spill].every((v) => typeof v === "boolean")
    || ![m.contextTokens, m.queryTokens, m.hippocampusTokens, m.tttStepsRun, m.retainedSpans, m.evictedCandidates].every((n) => bounded(n, MAX_TOKENS))
    || !duration(m.prefillMs) || !duration(m.queryMs) || (m.diff && !m.cacheHit)
    || m.spill !== (m.reason === "spill") || (m.backend === "cls_v2" && (m.spill || m.reason === "error"))) return null;
  return m;
}

export async function clsDispatch(provider, credentials, liveSession) {
  const endpoint = clsEndpoint(provider, credentials);
  const connectionId = credentials?.connectionId;
  if (!endpoint || !connectionId) return null;
  const binding = await getClsBinding(connectionId).catch(() => null);
  if (!binding?.enabled || endpoint !== binding.endpoint || !validModel(binding.model)) return null;
  const { model, policy } = binding;
  const headers = { "X-Hybrid-CLS-Policy": JSON.stringify(policy) };
  const sessionId = liveSession?.clientSessionId || liveSession?.id;
  if (liveSession?.apiKeyId && sessionId) {
    headers["X-Hybrid-CLS-Scope"] = createHash("sha256")
      .update(JSON.stringify([connectionId, model, liveSession.apiKeyId, sessionId])).digest("hex");
  }
  return {
    model, headers,
    observe(response) {
      const metrics = readClsMetrics(response);
      void recordClsMetrics(connectionId, model, metrics).catch(() => console.warn("[Hybrid CLS] Metrics could not be recorded"));
    },
  };
}
