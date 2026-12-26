export const HYBRID_CLS_DEFAULTS = Object.freeze({
  mode: "auto",
  minClsTokens: 8192,
  minReuseQueries: 2,
  expectedQueries: 1,
  maxCachedSessions: 8,
  budgetMiB: 32,
  salienceMode: "hybrid",
  tttSteps: 1,
  tttMicroChunkSize: 0,
  chunkSize: 256,
  maxHippocampusTokens: 1536,
  kvQuantBits: 4,
  incremental: false,
});

export const HYBRID_CLS_LIMITS = Object.freeze({
  minClsTokens: [1, 1048576],
  minReuseQueries: [1, 100],
  expectedQueries: [1, 100],
  maxCachedSessions: [1, 64],
  budgetMiB: [1, 256],
  tttSteps: [0, 4],
  tttMicroChunkSize: [0, 4096],
  chunkSize: [64, 4096],
  maxHippocampusTokens: [1, 16384],
});

export function validHybridClsPolicy(policy) {
  return !!policy && typeof policy === "object" && !Array.isArray(policy)
    && Object.keys(policy).length === Object.keys(HYBRID_CLS_DEFAULTS).length
    && ["auto", "cls_v2", "standard_kv"].includes(policy.mode)
    && ["hybrid", "intrinsic", "plugins"].includes(policy.salienceMode)
    && [4, 8].includes(policy.kvQuantBits)
    && typeof policy.incremental === "boolean"
    && Object.entries(HYBRID_CLS_LIMITS).every(([key, [min, max]]) =>
      Number.isInteger(policy[key]) && policy[key] >= min && policy[key] <= max)
    && policy.tttMicroChunkSize <= policy.chunkSize;
}
