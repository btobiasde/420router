"use client";

import { useEffect, useMemo, useRef, useState, useId } from "react";
import Card from "@/shared/components/Card";
import { Skeleton } from "@/shared/components/Loading";
import Badge from "@/shared/components/Badge";
import useProviderNames from "@/shared/hooks/useProviderNames";
import { fmtInt, fmtTok, fmtClock, providerDisplayName, usePrefersReducedMotion } from "./useLiveUsage";

function isSuccessStatus(status) {
  if (status === null || status === undefined) return false;
  const s = String(status).trim().toLowerCase();
  return s === "ok" || s.startsWith("2");
}

function statusLabel(status) {
  if (status === null || status === undefined || status === "") return "-";
  return String(status);
}

function rowKey(req) {
  return `${req?.timestamp ?? "none"}|${req?.requestedModel || req?.model || "unknown"}|${req?.clientTool || ""}|${req?.provider || ""}|${req?.promptTokens ?? ""}|${req?.completionTokens ?? ""}`;
}

function pendingTotal(pending) {
  if (!pending || typeof pending !== "object") return 0;
  const byModel = pending.byModel;
  if (byModel && typeof byModel === "object") {
    let total = 0;
    for (const value of Object.values(byModel)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) total += value;
    }
    if (total > 0) return total;
  }
  const byAccount = pending.byAccount;
  if (byAccount && typeof byAccount === "object") {
    let total = 0;
    for (const models of Object.values(byAccount)) {
      if (!models || typeof models !== "object") continue;
      for (const value of Object.values(models)) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0) total += value;
      }
    }
    return total;
  }
  return 0;
}

function DetailItem({ label, value, title }) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="truncate font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{label}</dt>
      <dd className="text-[11px] tabular-nums text-muted truncate">{value}</dd>
    </div>
  );
}

function FeedSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-1 py-1">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-2 px-2 py-2">
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className="h-3 w-14 shrink-0" />
          <Skeleton className="h-3 flex-1" />
          <Skeleton className="hidden h-3 w-16 shrink-0 sm:block" />
          <Skeleton className="h-3 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function ActivityFeed({ recentRequests, errorProvider, pending, connected }) {
  const [expandedId, setExpandedId] = useState(null);
  const reducedMotion = usePrefersReducedMotion();
  const providerName = useProviderNames();
  const everConnectedRef = useRef(false);
  const [mounted, setMounted] = useState(false);
  const buttonRefs = useRef(new Map());
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "_");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!expandedId) return;
    const el = buttonRefs.current.get(expandedId);
    if (el) el.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
  }, [expandedId, reducedMotion]);

  useEffect(() => {
    if (connected) everConnectedRef.current = true;
  }, [connected]);

  const rows = useMemo(() => {
    const source = Array.isArray(recentRequests) ? recentRequests.slice(0, 12) : [];
    const counts = new Map();
    return source.map((req) => {
      const b = rowKey(req);
      const n = counts.get(b) ?? 0;
      counts.set(b, n + 1);
      return { req, key: n === 0 ? b : `${b}#${n}` };
    });
  }, [recentRequests]);
  const inFlightTotal = useMemo(() => pendingTotal(pending), [pending]);

  const badge = connected ? (
    errorProvider ? (
      <span title="Errors reported by this provider in the last 10 seconds" className="inline-flex">
        <Badge variant="error" size="sm" dot>
          {errorProvider} errors
        </Badge>
      </span>
    ) : (
      <span title="Live stream connected - completed requests appear here in real time" className="inline-flex">
        <Badge variant="success" size="sm" dot>
          Feed live
        </Badge>
      </span>
    )
  ) : (
    <span title="Live stream disconnected - showing recent session activity from polling, reconnecting automatically" className="inline-flex">
      <Badge variant="warning" size="sm" dot>
        Polling
      </Badge>
    </span>
  );

  return (
    <Card title="Activity" icon="monitoring" action={badge} padding="sm" className="flex min-h-0 flex-col">
      {inFlightTotal > 0 ? (
        <div
          className="mb-2 flex items-center gap-1.5 bg-w-10 px-2 py-1.5 text-[11px] text-muted"
          title="In-flight requests from the live feed, including untracked requests"
        >
          <span className="material-symbols-outlined text-[14px] text-warning" aria-hidden="true">
            hourglass_top
          </span>
          <span>
            <span className="font-medium tabular-nums text-w-90">{fmtInt(inFlightTotal)}</span> in flight now (all requests incl. untracked)
          </span>
        </div>
      ) : null}

      {!connected && !everConnectedRef.current && rows.length === 0 ? (
        <div>
          <FeedSkeleton />
          <p className="sr-only" role="status">
            Connecting to live stream
          </p>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
          <span className="material-symbols-outlined text-[28px] text-foreground" aria-hidden="true">
            monitoring
          </span>
          <p className="text-[13px] font-medium text-w-90">No requests yet.</p>
          <p className="max-w-[260px] text-[12px] leading-relaxed text-muted">
            Completed requests appear here in real time.
          </p>
        </div>
      ) : (
        <div className="custom-scrollbar -mx-1 max-h-[320px] min-h-0 flex-1 overflow-y-auto px-1" role="log" aria-label="Recent completed requests" aria-atomic="false">
          <ul className="space-y-0.5">
            {rows.map(({ req, key }, index) => {
              const expanded = expandedId === key;
              const ok = isSuccessStatus(req?.status);
              const modelName = req?.requestedModel || req?.model || "unknown";
              const routedModel = req?.model && req.model !== modelName ? req.model : null;
              const statusText = statusLabel(req?.status);
              const providerLabel = req?.provider ? providerDisplayName(req.provider, providerName) : null;
              const tokensTitle = `Prompt ${fmtInt(req?.promptTokens)} tokens in, ${fmtInt(req?.completionTokens)} tokens out`;
              const detailsId = `${baseId}-${key.replace(/[^a-zA-Z0-9_-]/g, "_")}-details`;
              return (
                <li key={key} className={mounted && !reducedMotion && index === 0 ? "fade-in" : ""}>
                  <button
                    type="button"
                    ref={(el) => {
                      if (el) buttonRefs.current.set(key, el);
                      else buttonRefs.current.delete(key);
                    }}
                    onClick={() => setExpandedId(expanded ? null : key)}
                    aria-expanded={expanded}
                    aria-controls={detailsId}
                    title={`Request details - ${modelName} - ${statusText}`}
                    className="flex w-full items-center gap-2 px-2 py-2 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 active:bg-w-10 motion-reduce:transition-none"
                  >
                    <span
                      className={`material-symbols-outlined shrink-0 text-[16px] leading-none ${ok ? "text-highlight" : "text-danger"}`}
                      aria-hidden="true"
                    >
                      {ok ? "check_circle" : "error"}
                    </span>
                    <span className="sr-only">{ok ? "succeeded" : "failed"}</span>
                    <span className="w-14 shrink-0 text-[11px] tabular-nums text-muted" title={req?.timestamp || undefined}>
                      {fmtClock(req?.timestamp)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-w-90" title={routedModel ? `${modelName} routed to ${routedModel}` : modelName}>
                      {modelName}
                    </span>
                    {providerLabel ? (
                      <span className="hidden shrink-0 text-[11px] text-muted sm:inline" title={`Provider: ${providerLabel}`}>
                        {providerLabel}
                      </span>
                    ) : null}
                    {req?.clientTool ? (
                      <span className="hidden max-w-[110px] shrink-0 truncate text-[11px] text-muted md:inline" title={`Client: ${req.clientTool}`}>
                        {req.clientTool}
                      </span>
                    ) : null}
                    <span className="shrink-0 text-[11px] tabular-nums text-muted" title={tokensTitle}>
                      in {fmtTok(req?.promptTokens)} - out {fmtTok(req?.completionTokens)}
                    </span>
                    <span className={`material-symbols-outlined shrink-0 text-[16px] leading-none text-faint transition-transform duration-150 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} aria-hidden="true">
                      expand_more
                    </span>
                  </button>
                  <div
                    id={detailsId}
                    role="region"
                    aria-label="Request details"
                    hidden={!expanded}
                    className="grid transition-[grid-template-rows] duration-150 motion-reduce:transition-none"
                    style={{ gridTemplateRows: expanded ? "1fr" : "0fr" }}
                  >
                    <div className="overflow-hidden">
                      <div className={`pb-2 pl-8 pr-2 pt-0.5 ${mounted && !reducedMotion && expanded ? "fade-in" : ""}`}>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 bg-w-5 px-2.5 py-2">
                          <DetailItem label="Requested model" value={modelName} title={modelName} />
                          <DetailItem label="Routed model" value={routedModel || modelName} title={routedModel || modelName} />
                          <DetailItem label="Status" value={statusText} title={statusText} />
                          <DetailItem label="Time" value={fmtClock(req?.timestamp)} title={req?.timestamp || undefined} />
                          <DetailItem label="Prompt tokens" value={fmtInt(req?.promptTokens)} title={`${fmtInt(req?.promptTokens)} prompt tokens`} />
                          <DetailItem label="Completion tokens" value={fmtInt(req?.completionTokens)} title={`${fmtInt(req?.completionTokens)} completion tokens`} />
                          {providerLabel ? <DetailItem label="Provider" value={providerLabel} title={providerLabel} /> : null}
                          {req?.clientTool ? <DetailItem label="Client tool" value={req.clientTool} title={req.clientTool} /> : null}
                          {typeof req?.cachedTokens === "number" && req.cachedTokens > 0 ? (
                            <DetailItem label="Cached tokens" value={fmtInt(req.cachedTokens)} title={`${fmtInt(req.cachedTokens)} cached tokens`} />
                          ) : null}
                        </dl>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}

export default ActivityFeed;
