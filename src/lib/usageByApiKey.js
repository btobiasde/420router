export function summarizeByApiKey(byApiKey = {}) {
  const groups = {};
  for (const item of Object.values(byApiKey)) {
    const id = item.apiKeyKey || item.keyName || "unknown";
    if (!groups[id]) {
      groups[id] = {
        id,
        keyName: item.keyName || "Unknown Key",
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        cost: 0,
        models: new Set(),
        lastUsed: item.lastUsed || null,
      };
    }
    const g = groups[id];
    g.requests += item.requests || 0;
    g.promptTokens += item.promptTokens || 0;
    g.completionTokens += item.completionTokens || 0;
    g.cost += item.cost || 0;
    if (item.rawModel) g.models.add(item.rawModel);
    if (item.lastUsed && (!g.lastUsed || new Date(item.lastUsed) > new Date(g.lastUsed))) {
      g.lastUsed = item.lastUsed;
    }
  }
  return Object.values(groups)
    .map((g) => ({ ...g, models: g.models.size, totalTokens: g.promptTokens + g.completionTokens }))
    .sort((a, b) => b.requests - a.requests);
}
