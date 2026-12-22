"use client";

import { useState } from "react";
import Card from "@/shared/components/Card";
import { Skeleton } from "@/shared/components/Loading";
import { cn } from "@/shared/utils/cn";
import { fmtInt, fmtPct, fmtTok } from "./useLiveUsage";

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function num(v) {
  return isFiniteNumber(v) ? v : 0;
}

const REWRITES_TITLE = "Sessions whose cache write exceeded 30k tokens or 30% of prompt";

function LegendRow({ dotClass, label, value, pct, title, activeKey, rowKey, onActive }) {
  const isActive = activeKey === rowKey;
  const dimmed = activeKey !== null && !isActive;
  return (
 <div
 role="img"
 tabIndex={0}
 aria-label={title}
 title={title}
 onMouseEnter={() => onActive(rowKey)}
 onMouseLeave={() => onActive(null)}
 onFocus={() => onActive(rowKey)}
 onBlur={() => onActive(null)}
 className={cn(
 "flex items-center gap-2 px-1.5 -mx-1.5 py-1 text-[11px] transition-[background-color,opacity] duration-150 motion-reduce:transition-none hover:bg-w-5 focus-visible:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70",
 isActive && "bg-w-5",
 dimmed && "opacity-45"
 )}
 >
 <span className={cn("size-1.5 shrink-0 transition-[background-color,opacity] duration-150 motion-reduce:transition-none", dotClass, isActive && "bg-foreground")} aria-hidden="true" />
 <span className="min-w-0 flex-1 truncate text-muted">{label}</span>
 <span className="shrink-0 tabular-nums text-muted">{pct}</span>
 <span className="shrink-0 font-medium tabular-nums text-w-90">{value}</span>
 </div>
  );
}

function RewritesRow({ value }) {
  return (
 <div className="flex items-center gap-2 px-1.5 -mx-1.5 py-1 text-[11px] transition-[background-color,opacity] duration-150 motion-reduce:transition-none hover:bg-w-5">
 <span className="size-1.5 shrink-0 bg-foreground" aria-hidden="true" />
 <span className="min-w-0 flex-1 truncate text-muted">Rewrites (active sessions)</span>
 <span className="sr-only">{REWRITES_TITLE}</span>
 <span className="shrink-0 font-medium tabular-nums text-w-90">{fmtInt(value)}</span>
 </div>
  );
}

export function CachePanel({ cache, rewrites, summary }) {
  const [activeSeg, setActiveSeg] = useState(null);
  const read = Math.max(0, num(cache?.readTokens));
  const write = Math.max(0, num(cache?.writeTokens));
  const context = Math.max(0, num(cache?.contextTokens));
  const rawHitRate = isFiniteNumber(cache?.hitRate)
 ? cache.hitRate
 : isFiniteNumber(summary?.cacheHitRate)
 ? summary.cacheHitRate
 : null;
  const hitRate = rawHitRate === null ? null : Math.min(1, Math.max(0, rawHitRate));
  const rewritesValue = isFiniteNumber(rewrites)
 ? Math.max(0, rewrites)
 : isFiniteNumber(summary?.rewrites)
 ? Math.max(0, summary.rewrites)
 : null;
  const hasCacheData = Boolean(cache) && [cache?.readTokens, cache?.writeTokens, cache?.contextTokens].some(isFiniteNumber);

  if (!hasCacheData) {
 return (
 <Card title="Cache" icon="database" padding="md">
 <div className="space-y-2.5" aria-busy="true">
 <Skeleton className="h-6 w-20" />
 <Skeleton className="h-2 w-full " />
 <div className="space-y-1.5 pt-1">
 <Skeleton className="h-3 w-3/4" />
 <Skeleton className="h-3 w-2/3" />
 <Skeleton className="h-3 w-1/2" />
 </div>
 </div>
 <span className="sr-only">Loading cache data</span>
 </Card>
 );
  }

  const effContext = Math.max(context, read + write);
  const uncached = Math.max(0, effContext - read - write);
  const readPct = effContext > 0 ? Math.min(100, Math.max(0, (read / effContext) * 100)) : 0;
  const writePct = effContext > 0 ? Math.min(100, Math.max(0, (write / effContext) * 100)) : 0;
  const uncachedPct = Math.max(0, 100 - readPct - writePct);
  const isEmpty = effContext === 0 && read === 0 && write === 0;
  const showBar = hitRate !== null && effContext > 0;
  const hitDisplay = hitRate === null ? "-" : fmtPct(hitRate, 1);
  const barTitle = effContext > 0
 ? `Read ${fmtInt(read)} (${fmtPct(read / effContext, 1)}) - Write ${fmtInt(write)} (${fmtPct(write / effContext, 1)}) - Uncached ${fmtInt(uncached)} (${fmtPct(uncached / effContext, 1)}) of ${fmtInt(effContext)} input tokens`
 : "No cache tokens yet.";
  const barLabel = hitRate === null
 ? `Cache composition, read ${fmtInt(read)}, write ${fmtInt(write)}, uncached ${fmtInt(uncached)} of ${fmtInt(effContext)} input tokens`
 : `Cache hit rate ${fmtPct(hitRate, 1)}, read ${fmtInt(read)}, write ${fmtInt(write)}, uncached ${fmtInt(uncached)} of ${fmtInt(effContext)} input tokens`;

  const segClass = (keyName) => cn(
 "h-full transition-[width,opacity] duration-300 ease-out motion-reduce:transition-none",
 activeSeg !== null && activeSeg !== keyName && "opacity-30"
  );

  return (
 <Card
 title="Cache"
 icon="database"
 padding="md"
 action={effContext > 0 ? (
 <span className="shrink-0 text-[11px] tabular-nums text-muted" title={`${fmtInt(effContext)} input tokens in window`}>
 {fmtTok(effContext)} tokens
 </span>
 ) : null}
 >
 <div className="flex items-baseline gap-1.5">
 <span className="text-xl font-medium tabular-nums tracking-tight text-w-90">
 {hitDisplay}
 </span>
 <span className="text-[11px] text-muted">hit rate</span>
 </div>

 <div
 className="mt-2.5 flex h-2 overflow-hidden bg-w-10"
 role="img"
 aria-label={barLabel}
 title={barTitle}
 >
 {showBar ? (
 <>
 <div
 tabIndex={0}
 role="img"
 aria-label={`Read from cache ${fmtInt(read)} tokens, ${fmtPct(read / effContext, 1)}`}
 title={`Read from cache: ${fmtInt(read)} tokens (${fmtPct(read / effContext, 1)} of input)`}
 className={cn(segClass("read"), "bg-info cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/40")}
 style={{ width: `${readPct}%` }}
 onMouseEnter={() => setActiveSeg("read")}
 onMouseLeave={() => setActiveSeg(null)}
 onFocus={() => setActiveSeg("read")}
 onBlur={() => setActiveSeg(null)}
 />
 <div
 tabIndex={0}
 role="img"
 aria-label={`Written to cache ${fmtInt(write)} tokens, ${fmtPct(write / effContext, 1)}`}
 title={`Written to cache: ${fmtInt(write)} tokens (${fmtPct(write / effContext, 1)} of input)`}
 className={cn(segClass("write"), "bg-warning cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/40")}
 style={{ width: `${writePct}%` }}
 onMouseEnter={() => setActiveSeg("write")}
 onMouseLeave={() => setActiveSeg(null)}
 onFocus={() => setActiveSeg("write")}
 onBlur={() => setActiveSeg(null)}
 />
 <div
 tabIndex={0}
 role="img"
 aria-label={`Uncached input ${fmtInt(uncached)} tokens, ${fmtPct(uncached / effContext, 1)}`}
 title={`Uncached input: ${fmtInt(uncached)} tokens (${fmtPct(uncached / effContext, 1)} of input)`}
 className={cn(segClass("uncached"), "bg-faint/40 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/40")}
 style={{ width: `${uncachedPct}%` }}
 onMouseEnter={() => setActiveSeg("uncached")}
 onMouseLeave={() => setActiveSeg(null)}
 onFocus={() => setActiveSeg("uncached")}
 onBlur={() => setActiveSeg(null)}
 />
 </>
 ) : null}
 </div>

 {isEmpty ? (
 <div className="mt-3.5 border-t border-w-8-subtle pt-2.5">
 <div className="flex items-center gap-2 py-1 text-[11px] text-muted">
 <span className="material-symbols-outlined text-[14px] text-faint" aria-hidden="true">inbox</span>
 <span>No cache tokens yet.</span>
 </div>
 <RewritesRow value={rewritesValue} />
 </div>
 ) : (
 <div className="mt-3.5 space-y-0.5 border-t border-w-8-subtle pt-2.5">
 <LegendRow
 dotClass="bg-info"
 label="Read"
 value={fmtTok(read)}
 pct={effContext > 0 ? fmtPct(read / effContext, 1) : "-"}
 title={`Read from cache: ${fmtInt(read)} tokens${effContext > 0 ? ` (${fmtPct(read / effContext, 1)} of input)` : ""}`}
 activeKey={activeSeg}
 rowKey="read"
 onActive={setActiveSeg}
 />
 <LegendRow
 dotClass="bg-warning"
 label="Write"
 value={fmtTok(write)}
 pct={effContext > 0 ? fmtPct(write / effContext, 1) : "-"}
 title={`Written to cache: ${fmtInt(write)} tokens${effContext > 0 ? ` (${fmtPct(write / effContext, 1)} of input)` : ""}`}
 activeKey={activeSeg}
 rowKey="write"
 onActive={setActiveSeg}
 />
 <LegendRow
 dotClass="bg-faint/40"
 label="Uncached"
 value={fmtTok(uncached)}
 pct={effContext > 0 ? fmtPct(uncached / effContext, 1) : "-"}
 title={`Uncached input: ${fmtInt(uncached)} tokens${effContext > 0 ? ` (${fmtPct(uncached / effContext, 1)} of input)` : ""}`}
 activeKey={activeSeg}
 rowKey="uncached"
 onActive={setActiveSeg}
 />
 <RewritesRow value={rewritesValue} />
 </div>
 )}
 </Card>
  );
}

export default CachePanel;
