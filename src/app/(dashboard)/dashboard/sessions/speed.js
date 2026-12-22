export const PHASES = [
  { key: "uploadMs", label: "Upload", hint: "Client sends the request to the server", color: "bg-w-20" },
  { key: "waitMs", label: "Wait", hint: "Router waited for a limit or tried other accounts", color: "bg-warning" },
  { key: "routerMs", label: "Router", hint: "Router work: auth, translation, prompts", color: "bg-w-40" },
  { key: "ttftMs", label: "Anthropic", hint: "Anthropic: queue and reading the context until the first token", color: "bg-foreground" },
  { key: "genMs", label: "Generation", hint: "Model writes the answer", color: "bg-highlight" },
];

export const ROUTER_SLOW_MS = 500;
export const LOOP_LAG_SLOW_MS = 100;
export const CPU_HOT_PCT = 85;
export const TTFT_SLOW_MS = 10000;
export const TPS_SLOW = 30;

export const fmtMs = (ms) => {
  if (ms == null || !Number.isFinite(ms)) return "-";
  if (ms >= 60000) return `${(ms / 60000).toFixed(1)}m`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)}s`;
  return `${Math.round(ms)}ms`;
};

export const fmtTps = (v) => (v == null || !Number.isFinite(v) ? "-" : `${Math.round(v)} tok/s`);

export function verdict(t) {
  if (!t) return null;
  if (t.ok === false) return { label: "Failed", tone: "error", text: "The request failed. See the error count and the router log." };
  if ((t.waitMs || 0) >= 2000) return { label: "Limit / fallback", tone: "warning", text: "Most time went to waiting for an account limit or trying other accounts." };
  if ((t.routerMs || 0) >= ROUTER_SLOW_MS) return { label: "Router slow", tone: "warning", text: "The router itself took longer than usual." };
  if ((t.uploadMs || 0) >= 2000) return { label: "Slow upload", tone: "warning", text: "Sending the request from the client took long: large context or slow connection." };
  if ((t.ttftMs || 0) >= TTFT_SLOW_MS) {
    return (t.cacheWriteTokens || 0) > 30000
      ? { label: "Cache rebuilt", tone: "warning", text: "Anthropic had to read the whole context again (cache miss). Router is fine." }
      : { label: "Anthropic slow", tone: "warning", text: "Long wait at Anthropic before the first token: large context, high effort or busy model. Router is fine." };
  }
  if (t.tps != null && t.tps < TPS_SLOW) return { label: "Slow output", tone: "info", text: "Anthropic generated slowly. Router is fine." };
  return { label: "Normal", tone: "success", text: "Router added little time. The rest is the model." };
}

export const TONE_CLASS = {
  success: "text-highlight",
  warning: "text-warning",
  error: "text-danger",
  info: "text-foreground",
};
