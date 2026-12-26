import { getProviderConnections, getProviderConnectionById } from "@/lib/db/repos/connectionsRepo.js";
import { getClsBinding, listClsBindings, saveClsBinding } from "@/lib/db/repos/hybridClsRepo.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy.js";
import { HYBRID_CLS_DEFAULTS } from "@/shared/constants/hybridCls.js";
import { proxyAwareFetch } from "open-sse/utils/proxyFetch.js";
import { clsEndpoint, serviceStatus } from "./protocol.js";

const CONTROL_TIMEOUT_MS = 10000;
const MAX_STATUS_BYTES = 8192;

function describe(connection, binding) {
  const endpoint = clsEndpoint(connection.provider, connection);
  if (!endpoint) return null;
  const current = binding?.endpoint === endpoint ? binding : null;
  return {
    id: connection.id,
    name: connection.name || connection.providerSpecificData.nodeName || connection.provider,
    provider: connection.provider,
    prefix: connection.providerSpecificData.prefix || connection.provider,
    active: connection.isActive,
    model: current?.model ?? null,
    enabled: current?.enabled === true,
    policy: current?.policy ?? HYBRID_CLS_DEFAULTS,
  };
}

export async function clsControlState() {
  const [accounts, bindings] = await Promise.all([getProviderConnections(), listClsBindings()]);
  return {
    connections: accounts.map((c) => describe(c, bindings.get(c.id))).filter(Boolean),
    defaults: HYBRID_CLS_DEFAULTS,
  };
}

async function readStatus(response) {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/json")) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_STATUS_BYTES) return null;
      chunks.push(value);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return result?.success === true ? serviceStatus(result.data) : null;
  } finally { await reader.cancel(); }
}

async function contactService(connection, endpoint, action) {
  const proxy = await resolveConnectionProxyConfig(connection.providerSpecificData);
  if (proxy.source === "error") return null;
  const response = await proxyAwareFetch(`${endpoint}/hybrid-cls/${action}`, {
    method: action === "clear" ? "POST" : "GET",
    headers: { Authorization: `Bearer ${connection.apiKey}`, Accept: "application/json" },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
  }, proxy);
  return readStatus(response);
}

export async function updateClsControl({ connectionId, action, enabled, policy }) {
  const [connection, binding] = await Promise.all([getProviderConnectionById(connectionId), getClsBinding(connectionId)]);
  const endpoint = connection && clsEndpoint(connection.provider, connection);
  if (!endpoint) return { status: 404, message: "Select an OpenAI-compatible chat connection using HTTPS or loopback." };
  const current = describe(connection, binding);
  let model = current.model;
  if (action || enabled) {
    const check = (verb) => contactService(connection, endpoint, verb).catch(() => null);
    const status = await check("status");
    if (!status) return { status: 502, message: "No compatible Hybrid CLS service responded. Check the /v1 URL and provider key." };
    if (action === "clear") {
      const cleared = await check("clear");
      if (!cleared || cleared.sessions !== 0) return { status: 502, message: "The service did not confirm a cache reset." };
      return { data: cleared };
    }
    if (!status.clsSupported) return { status: 422, message: "The service needs Hybrid CLS-v2 and a model with supported LoRA targets." };
    if (action === "status") return { data: status };
    model = status.model;
  }
  await saveClsBinding({ connectionId, endpoint, model, enabled, policy, provider: connection.provider });
  return { data: { ...current, model, enabled, policy } };
}
