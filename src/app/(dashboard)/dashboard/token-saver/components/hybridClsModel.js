import { HYBRID_CLS_LIMITS } from "@/shared/constants/hybridCls.js";

export const MODE_OPTIONS = [
  { value: "auto", label: "Auto", hint: "Picks CLS-v2 or standard KV per request." },
  { value: "cls_v2", label: "CLS-v2", hint: "Forces CLS-v2 for requests on this connection." },
  { value: "standard_kv", label: "Standard KV", hint: "Keeps the standard KV cache for every request." },
];

export const SALIENCE_OPTIONS = [
  { value: "hybrid", label: "Hybrid" },
  { value: "intrinsic", label: "Intrinsic" },
  { value: "plugins", label: "Plugins" },
];

export const KV_BITS_OPTIONS = [
  { value: "4", label: "4 bit" },
  { value: "8", label: "8 bit" },
];

export const FIELD_GROUPS = [
  {
    id: "selection",
    title: "When to use CLS-v2",
    fields: [
      { name: "minClsTokens", label: "Min context tokens", hint: "Auto selects CLS at this threshold or when reuse qualifies" },
      { name: "minReuseQueries", label: "Min reuse queries", hint: "Queries a context needs to be worth caching" },
      { name: "expectedQueries", label: "Expected queries", hint: "Assumed queries per context" },
    ],
  },
  {
    id: "cache",
    title: "Session cache",
    fields: [
      { name: "maxCachedSessions", label: "Max cached sessions" },
      { name: "budgetMiB", label: "Register budget (MiB)", hint: "Per session, excluding unpacked adapters and KV" },
      { name: "kvQuantBits", label: "KV quantization", hint: "Support and answer quality depend on the model", options: KV_BITS_OPTIONS },
    ],
  },
  {
    id: "advanced",
    title: "Advanced",
    advanced: true,
    fields: [
      { name: "salienceMode", label: "Salience mode", options: SALIENCE_OPTIONS },
      { name: "chunkSize", label: "Chunk size" },
      { name: "maxHippocampusTokens", label: "Max hippocampus tokens" },
      { name: "tttSteps", label: "TTT steps" },
      { name: "tttMicroChunkSize", label: "TTT micro chunk size", hint: "Cannot exceed the chunk size" },
    ],
  },
];

const NUMERIC_FIELDS = FIELD_GROUPS.flatMap((group) => group.fields)
  .filter((field) => !field.options)
  .map((field) => field.name);

export const ADVANCED_FIELDS = FIELD_GROUPS.filter((group) => group.advanced)
  .flatMap((group) => group.fields)
  .map((field) => field.name);

const POLICY_KEYS = [
  "mode",
  "minClsTokens",
  "minReuseQueries",
  "expectedQueries",
  "maxCachedSessions",
  "budgetMiB",
  "salienceMode",
  "tttSteps",
  "tttMicroChunkSize",
  "chunkSize",
  "maxHippocampusTokens",
  "kvQuantBits",
];

export function policyToDraft(policy) {
  return Object.fromEntries(POLICY_KEYS.map((key) => [key, String(policy?.[key] ?? "")]));
}

export function connectionToDraft(connection, defaults) {
  return {
    enabled: Boolean(connection.enabled),
    incremental: Boolean(connection.policy?.incremental ?? defaults?.incremental),
    ...policyToDraft({ ...defaults, ...connection.policy }),
  };
}

export function isSameDraft(a, b) {
  return a.enabled === b.enabled && a.incremental === b.incremental && POLICY_KEYS.every((key) => a[key] === b[key]);
}

export function validateDraft(draft) {
  const errors = {};
  for (const name of NUMERIC_FIELDS) {
    const [min, max] = HYBRID_CLS_LIMITS[name];
    const raw = draft[name].trim();
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < min || value > max) {
      errors[name] = `Whole number from ${min} to ${max}`;
    }
  }
  if (!errors.tttMicroChunkSize && !errors.chunkSize && Number(draft.tttMicroChunkSize) > Number(draft.chunkSize)) {
    errors.tttMicroChunkSize = `Cannot exceed the chunk size (${draft.chunkSize.trim()})`;
  }
  return errors;
}

export function draftToPolicy(draft) {
  const policy = {
    mode: draft.mode,
    salienceMode: draft.salienceMode,
    kvQuantBits: Number(draft.kvQuantBits),
    incremental: draft.incremental,
  };
  for (const name of NUMERIC_FIELDS) policy[name] = Number(draft[name]);
  return policy;
}

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];
const BYTE_STEP = 1024;

export function formatBytes(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "-";
  let size = Number(value);
  let unit = 0;
  while (size >= BYTE_STEP && unit < BYTE_UNITS.length - 1) {
    size /= BYTE_STEP;
    unit += 1;
  }
  return `${unit === 0 ? size : size.toFixed(1)} ${BYTE_UNITS[unit]}`;
}
