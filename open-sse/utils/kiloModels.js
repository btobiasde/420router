const KILO_MODELS_URL = "https://api.kilo.ai/api/gateway/models";
const CATALOG_CAP = 48;

export async function fetchKiloGatewayModels({ timeoutMs = 10000 } = {}) {
  const res = await fetch(KILO_MODELS_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Kilo API returned ${res.status}`);
  const json = await res.json();
  return Array.isArray(json?.data) ? json.data : [];
}

export function pickKiloCatalog(all) {
  const seen = new Set();
  const out = [];
  const push = (m) => {
    if (!m?.id || seen.has(m.id)) return;
    seen.add(m.id);
    out.push({
      id: m.id,
      name: m.name || m.id,
      isFree: m.isFree === true,
      context_length: m.context_length || 0,
    });
  };
  for (const m of all) if (String(m.id).startsWith("kilo-auto/")) push(m);
  for (const m of all) if (m.isFree === true) push(m);
  for (const m of all) {
    if (out.length >= CATALOG_CAP) break;
    push(m);
  }
  return out;
}
