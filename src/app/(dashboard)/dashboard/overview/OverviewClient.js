"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Badge,
  Button,
  Card,
  Crosshairs,
  EmptyState,
  PageHeader,
  Skeleton,
  StatTile,
  Tooltip,
} from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";
import { fetchJson } from "@/shared/services/clientFetchCache";
import { cn } from "@/shared/utils/cn";
import {
  formatAgo,
  formatCompact,
  formatInt,
  formatMs,
  formatPercent,
  formatTime,
  formatUsd,
} from "@/shared/utils/format";
import OverviewChart from "./OverviewChart";
import NewModelsCard from "./NewModelsCard";
import RecentEventsCard from "./RecentEventsCard";

const LIVE_POLL_MS = 10 * 1000;
const OVERVIEW_POLL_MS = 30 * 1000;
const LIVE_URL = "/api/sessions/live?minutes=15";
const OVERVIEW_URL = "/api/overview";

const STATE_BADGE = {
  ok: { variant: "highlight", dot: true, label: "OK" },
  degraded: { variant: "warning", dot: true, label: "Degraded" },
  failing: { variant: "danger", dot: true, label: "Failing" },
  idle: { variant: "default", dot: true, label: "Idle" },
  off: { variant: "default", dot: false, label: "Off" },
  scheduled: { variant: "default", dot: false, label: "Off hours" },
};

const SEVERITY_DOT = {
  danger: "bg-danger",
  warning: "bg-warning",
  info: "bg-highlight",
};

const TONE_CLASS = {
  good: "text-highlight",
  bad: "text-danger",
  neutral: "text-muted",
  muted: "text-faint",
};

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function formatTokS(value) {
  if (!isNum(value)) return "-";
  if (value > 0 && value < 0.1) return value.toFixed(2);
  if (value < 10) return value.toFixed(1);
  return formatInt(value);
}

function formatRate(value) {
  if (!isNum(value)) return "-";
  return formatPercent(value);
}

function deltaOf(current, previous) {
  if (!isNum(current) || !isNum(previous)) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

function toneFor(delta, invert = false) {
  if (delta === null) return "muted";
  const threshold = 0.005;
  if (Math.abs(delta) < threshold) return "neutral";
  const up = delta > 0;
  const good = invert ? !up : up;
  return good ? "good" : "bad";
}

function DeltaLine({ delta, invert = false, neutral = false, label = "vs previous 24 h" }) {
  if (delta === null) {
    return <span className="text-[12px] text-muted">No earlier data to compare</span>;
  }
  const pct = Math.abs(delta) < 0.005 ? 0 : delta;
  const tone = neutral ? "neutral" : toneFor(delta, invert);
  return (
    <span className={cn("inline-flex items-center gap-1 text-[12px]", TONE_CLASS[tone])}>
      {pct !== 0 ? (
        <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
          {pct > 0 ? "arrow_upward" : "arrow_downward"}
        </span>
      ) : null}
      <span className="font-mono">{pct === 0 ? "0%" : formatPercent(Math.abs(pct))}</span>
      <span className="text-muted">{label}</span>
    </span>
  );
}

function LiveLine({ live, loading }) {
  const summary = live?.summary;
  if (!summary) {
    return (
      <span className="inline-flex items-center gap-2 text-[13px] text-muted" role="status" aria-busy="true">
        <span className="skel h-3 w-32" />
        {loading ? null : <span>Live numbers are unavailable right now.</span>}
      </span>
    );
  }
  const running = Number(summary.runningSessions) || 0;
  const outTokS = isNum(summary.outTokS) ? summary.outTokS : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-w-70">
      <span aria-hidden="true" className="live-dot inline-block size-1.5 shrink-0 bg-highlight" />
      <span>
        <span className="font-mono text-foreground">{formatInt(running)}</span> running {running === 1 ? "session" : "sessions"}
      </span>
      <span aria-hidden="true" className="text-faint">-</span>
      <span>
        <span className="font-mono text-foreground">{formatTokS(outTokS)}</span> tok/s now
      </span>
      <span aria-hidden="true" className="text-faint">-</span>
      <span className="text-muted">last 15 minutes</span>
    </span>
  );
}

function AttentionSection({ items, loading, error, onRetry }) {
  return (
    <section aria-label="Needs attention" className="flex min-w-0 flex-col gap-2">
      <h2 className="ui-kicker">Needs attention</h2>
      {loading ? (
        <Skeleton className="h-10 w-full" />
      ) : error ? (
        <div className="flex items-center justify-between gap-3 border border-w-10 bg-background px-4 py-3">
          <span className="text-[13px] text-muted">Could not load the attention list.</span>
          <button
            type="button"
            onClick={onRetry}
            className="h-7 shrink-0 border border-w-10 px-2.5 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-w-5"
          >
            Retry
          </button>
        </div>
      ) : !items || items.length === 0 ? (
        <div className="flex items-center gap-2.5 border border-w-10 bg-background px-4 py-3">
          <span aria-hidden="true" className="size-1.5 shrink-0 bg-highlight" />
          <span className="text-[13px] text-w-90">All systems normal</span>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-w-5 border border-w-10 bg-background">
          {items.map((item) => {
            const dotClass = SEVERITY_DOT[item?.severity] || SEVERITY_DOT.info;
            const body = (
              <div className="flex min-w-0 items-start gap-2.5 px-4 py-2.5">
                <span aria-hidden="true" className={cn("mt-1.5 size-1.5 shrink-0", dotClass)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-foreground">{item?.title || "Something needs attention"}</p>
                  {item?.detail ? <p className="truncate text-[12px] text-muted">{item.detail}</p> : null}
                </div>
              </div>
            );
            return (
              <li key={item?.id || item?.title} className="min-w-0">
                {item?.href ? (
                  <Link
                    href={item.href}
                    className="block min-w-0 transition-[background-color,color] duration-150 ease-terminal hover:bg-w-2"
                  >
                    {body}
                  </Link>
                ) : body}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function StatGrid({ data, loading, error, onRetry }) {
  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 border border-w-10 bg-background px-4 py-3">
        <span className="text-[13px] text-muted">Could not load the last 24 hours.</span>
        <button
          type="button"
          onClick={onRetry}
          className="h-7 shrink-0 border border-w-10 px-2.5 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-w-5"
        >
          Retry
        </button>
      </div>
    );
  }
  if (loading || !data) {
    return (
      <div className="grid grid-cols-2 gap-px border border-w-10 bg-w-10 lg:grid-cols-5" role="status" aria-busy="true">
        <span className="sr-only">Loading the last 24 hours</span>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className={cn("flex flex-col gap-2.5 bg-background px-5 pb-5 pt-[18px]", i === 4 && "col-span-2 lg:col-span-1")}>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
    );
  }
  const totals = data.totals || {};
  const previous = data.previous || {};
  const requestsDelta = deltaOf(totals.requests, previous.requests);
  const tokensDelta = deltaOf(totals.tokens, previous.tokens);
  const costDelta = deltaOf(totals.cost, previous.cost);
  const errorDelta = deltaOf(totals.errorRate, previous.errorRate);
  const cacheDelta = deltaOf(totals.cacheHitRate, previous.cacheHitRate);
  const hasCost = isNum(totals.cost);
  const hasError = isNum(totals.errorRate) && totals.failed !== null && totals.failed !== undefined;
  const hasCache = isNum(totals.cacheHitRate);

  return (
    <div className="relative grid grid-cols-2 gap-px border border-w-10 bg-w-10 lg:grid-cols-5">
      <Crosshairs />
      <StatTile
        label="Requests"
        value={formatInt(totals.requests)}
        className="min-w-0"
      >
        <div className="mt-1"><DeltaLine delta={requestsDelta} neutral /></div>
      </StatTile>
      <StatTile
        label="Tokens"
        value={formatCompact(totals.tokens)}
        className="min-w-0"
      >
        <div className="mt-1"><DeltaLine delta={tokensDelta} neutral /></div>
      </StatTile>
      <StatTile
        label="Est. cost"
        value={hasCost ? formatUsd(totals.cost) : "-"}
        className="min-w-0"
      >
        <div className="mt-1"><DeltaLine delta={costDelta} invert /></div>
      </StatTile>
      <StatTile
        label="Cache hit rate"
        value={hasCache ? formatRate(totals.cacheHitRate) : "-"}
        className="min-w-0"
      >
        <div className="mt-1">
          {cacheDelta === null ? (
            <span className="text-[12px] text-muted">No earlier data to compare</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[12px]">
              <span className="material-symbols-outlined text-[13px] text-w-70" aria-hidden="true">
                {cacheDelta > 0.005 ? "arrow_upward" : cacheDelta < -0.005 ? "arrow_downward" : "remove"}
              </span>
              <span className="font-mono text-w-90">{formatPercent(Math.abs(cacheDelta))}</span>
              <span className="text-muted">vs previous 24 h</span>
            </span>
          )}
        </div>
      </StatTile>
      <StatTile
        label="Error rate"
        value={hasError ? formatRate(totals.errorRate) : "-"}
        subtitle={hasError ? `${formatInt(totals.failed)} failed attempts` : undefined}
        className="col-span-2 min-w-0 lg:col-span-1"
      >
        <div className="mt-1"><DeltaLine delta={errorDelta} invert /></div>
      </StatTile>
    </div>
  );
}

function ShareBar({ ratio, className }) {
  const pct = isNum(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
  return (
    <span aria-hidden="true" className={cn("block h-0.5 w-full bg-w-5", className)}>
      <span className="block h-full bg-foreground" style={{ width: `${(pct * 100).toFixed(1)}%` }} />
    </span>
  );
}

function shareTitle(text, exact) {
  return exact ? `${text}: ${exact}` : text;
}

function TopList({ title, rows, loading, nameKey, emptyText }) {
  const total = useMemo(
    () => (Array.isArray(rows) ? rows.reduce((sum, row) => sum + (Number(row?.cost) || 0), 0) : 0),
    [rows]
  );
  return (
    <Card title={title} padding="none" className="flex min-w-0 flex-col">
      {loading ? (
        <div className="flex flex-col gap-3 p-4" role="status" aria-busy="true">
          <span className="sr-only">Loading {title}</span>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-0.5 w-full" />
            </div>
          ))}
        </div>
      ) : !rows || rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
          <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-foreground">bar_chart</span>
          <p className="text-[13px] text-muted">{emptyText}</p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-w-5">
          {rows.map((row, index) => {
            const name = row?.[nameKey] || "unknown";
            const requests = Number(row?.requests) || 0;
            const tokens = Number(row?.tokens) || 0;
            const cost = Number(row?.cost) || 0;
            const ratio = total > 0 ? cost / total : 0;
            const costText = formatUsd(row?.cost);
            const tokensText = formatCompact(tokens);
            return (
              <li key={`${name}-${index}`} className="flex min-w-0 flex-col gap-1.5 px-4 py-2.5">
                <div className="flex min-w-0 items-baseline justify-between gap-3">
                  <span
                    className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground"
                    title={name}
                  >
                    {name}
                  </span>
                  <span
                    className="shrink-0 font-mono text-[13px] text-w-90"
                    title={costText}
                  >
                    {costText}
                  </span>
                </div>
                <ShareBar ratio={ratio} />
                <div className="flex min-w-0 items-center justify-between gap-3 font-mono text-[11px] text-muted">
                  <span className="truncate" title={`${formatInt(requests)} requests`}>{formatCompact(requests)} {requests === 1 ? "request" : "requests"}</span>
                  <span className="shrink-0" title={`${formatInt(tokens)} tokens`}>{tokensText} tokens - {formatPercent(ratio)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function StateBadge({ account }) {
  const state = account?.state || "idle";
  const cfg = STATE_BADGE[state] || STATE_BADGE.idle;
  const badge = (
    <Badge variant={cfg.variant} dot={cfg.dot}>{cfg.label}</Badge>
  );
  if (state === "scheduled" && account?.scheduleLabel) {
    return <Tooltip text={account.scheduleLabel}>{badge}</Tooltip>;
  }
  return badge;
}

function errorTone(rate) {
  if (!isNum(rate)) return "text-muted";
  if (rate >= 0.05) return "text-danger";
  if (rate >= 0.01) return "text-warning";
  return "text-w-90";
}

const QUIET_STATES = new Set(["idle", "off"]);

function AccountsSection({ accounts: allAccounts, loading, onOpenProviders }) {
  const [showAll, setShowAll] = useState(false);
  const inUse = (allAccounts || []).filter((account) => !QUIET_STATES.has(account.state));
  const quietCount = (allAccounts || []).length - inUse.length;
  const accounts = showAll || inUse.length === 0 ? allAccounts : inUse;
  return (
    <Card
      title="Account health"
      padding="none"
      className="min-w-0"
      action={!loading && inUse.length > 0 && quietCount > 0 ? (
        <Button variant="ghost" size="xs" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}>
          {showAll ? "Hide unused" : `Show ${quietCount} unused`}
        </Button>
      ) : null}
    >
      {loading ? (
        <div className="flex flex-col gap-3 p-4" role="status" aria-busy="true">
          <span className="sr-only">Loading account health</span>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-7 shrink-0" />
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="ml-auto h-5 w-16" />
            </div>
          ))}
        </div>
      ) : !accounts || accounts.length === 0 ? (
        <EmptyState
          icon="dns"
          title="No accounts"
          description="Add a provider connection to see its health here."
          actionLabel="Open providers"
          onAction={onOpenProviders}
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="ui-table min-w-[760px]">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>State</th>
                  <th className="text-right">Requests</th>
                  <th className="text-right">Error rate</th>
                  <th>Last error</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => {
                  const href = `/dashboard/providers/${encodeURIComponent(account.provider || "")}`;
                  const failed = Number(account.failed) || 0;
                  const attempts = failed + (Number(account.requests) || 0);
                  const errorRateText = attempts > 0 ? formatRate(account.errorRate) : "-";
                  return (
                    <tr key={account.connectionId || `${account.provider}-${account.name}`}>
                      <td>
                        <Link href={href} className="group flex min-w-0 items-center gap-2.5">
                          <ProviderIcon
                            providerId={account.provider}
                            alt={account.providerName || account.provider}
                            size={20}
                            className="max-h-5 max-w-5 shrink-0 object-contain"
                            fallbackText={(account.providerName || account.provider || "?").slice(0, 2).toUpperCase()}
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] font-medium text-foreground group-hover:underline">{account.name || account.connectionId}</span>
                            <span className="block truncate font-mono text-[11px] text-w-70">{account.providerName || account.provider}</span>
                          </span>
                        </Link>
                      </td>
                      <td><StateBadge account={account} /></td>
                      <td className="text-right font-mono" title={formatInt(account.requests)}>{formatInt(account.requests)}</td>
                      <td className={cn("text-right font-mono", errorTone(account.errorRate))} title={failed > 0 ? `${formatInt(failed)} failed attempts` : undefined}>
                        {errorRateText}
                      </td>
                      <td className="font-mono text-[12px] text-w-70">
                        {account.lastErrorAt ? (
                          <Tooltip text={`${account.lastErrorLabel || "Error"} at ${formatTime(account.lastErrorAt)}`}>
                            <span className="whitespace-nowrap">{account.lastErrorLabel || "Error"} - {formatAgo(account.lastErrorAt)}</span>
                          </Tooltip>
                        ) : (
                          <span className="text-faint">None</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col divide-y divide-w-5 md:hidden">
            {accounts.map((account) => {
              const href = `/dashboard/providers/${encodeURIComponent(account.provider || "")}`;
              const failed = Number(account.failed) || 0;
              return (
                <li key={account.connectionId || `${account.provider}-${account.name}`} className="min-w-0">
                  <Link href={href} className="flex min-w-0 flex-col gap-2 px-4 py-3 hover:bg-w-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ProviderIcon
                        providerId={account.provider}
                        alt={account.providerName || account.provider}
                        size={20}
                        className="max-h-5 max-w-5 shrink-0 object-contain"
                        fallbackText={(account.providerName || account.provider || "?").slice(0, 2).toUpperCase()}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-foreground">{account.name || account.connectionId}</span>
                        <span className="block truncate font-mono text-[11px] text-w-70">{account.providerName || account.provider}</span>
                      </span>
                      <StateBadge account={account} />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] text-w-70">
                      <span title={formatInt(account.requests)}>{formatInt(account.requests)} req</span>
                      {failed + (Number(account.requests) || 0) > 0 ? <span className={errorTone(account.errorRate)} title={failed > 0 ? `${formatInt(failed)} failed attempts` : undefined}>{formatRate(account.errorRate)} errors</span> : null}
                      {account.lastErrorAt ? <span className="truncate">{account.lastErrorLabel || "Error"} - {formatAgo(account.lastErrorAt)}</span> : null}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

function probeStatusBadge(status) {
  if (status === "ok" || status === "success") return <Badge variant="highlight" dot>OK</Badge>;
  if (status === "busy") return <Badge variant="warning" dot>Busy</Badge>;
  if (!status) return <Badge>Unknown</Badge>;
  return <Badge variant="danger" dot>Error</Badge>;
}

function ProbesSection({ probes, loading }) {
  return (
    <Card
      title="Probe speeds"
      padding="none"
      className="min-w-0"
      action={(
        <Link
          href="/dashboard/probes"
          className="inline-flex items-center gap-1 text-[12px] font-medium text-w-90 transition-[background-color,color] duration-150 ease-terminal hover:text-foreground"
        >
          Open probes
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">arrow_forward</span>
        </Link>
      )}
    >
      {loading ? (
        <div className="flex flex-col gap-3 p-4" role="status" aria-busy="true">
          <span className="sr-only">Loading probe speeds</span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="ml-auto h-3.5 w-16" />
            </div>
          ))}
        </div>
      ) : !probes || probes.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
          <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-foreground">speed</span>
          <p className="text-[13px] text-muted">No probe results yet. Probes run within a minute when an account is active.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="ui-table min-w-[520px]">
            <thead>
              <tr>
                <th>Account</th>
                <th>Status</th>
                <th className="text-right">tok/s</th>
                <th className="text-right">TTFT</th>
                <th className="text-right">Measured</th>
              </tr>
            </thead>
            <tbody>
              {probes.map((probe) => (
                <tr key={probe.connectionId || probe.name}>
                  <td className="max-w-[220px] truncate">{probe.name || probe.connectionId}</td>
                  <td>{probeStatusBadge(probe.status)}</td>
                  <td className="text-right font-mono">{formatTokS(probe.tps)}</td>
                  <td className="text-right font-mono">{isNum(probe.ttftMs) ? formatMs(probe.ttftMs) : "-"}</td>
                  <td className="text-right font-mono text-[12px] text-w-70">{probe.at ? formatAgo(probe.at) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function readData(response) {
  if (!response || response.success === false) return null;
  return response.data || null;
}

export default function OverviewClient() {
  const router = useRouter();
  const [overview, setOverview] = useState(null);
  const [live, setLive] = useState(null);
  const [loading, setLoading] = useState(true);
  const [liveLoading, setLiveLoading] = useState(true);
  const [error, setError] = useState("");
  const [liveError, setLiveError] = useState(false);
  const overviewRef = useRef(null);
  const liveRef = useRef(null);

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const response = await fetchJson(OVERVIEW_URL, { ttl: 0 });
      const data = readData(response);
      if (!data) throw new Error("overview");
      overviewRef.current = data;
      setOverview(data);
      setError("");
    } catch {
      if (!overviewRef.current) setError("overview");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const loadLive = useCallback(async () => {
    try {
      const response = await fetchJson(LIVE_URL, { ttl: 0 });
      const data = readData(response);
      if (!data) throw new Error("live");
      liveRef.current = data;
      setLive(data);
      setLiveError(false);
    } catch {
      if (!liveRef.current) setLiveError(true);
    } finally {
      setLiveLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadOverview();
      loadLive();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOverview, loadLive]);

  useVisiblePolling(loadLive, LIVE_POLL_MS);
  useVisiblePolling(loadOverview, OVERVIEW_POLL_MS);

  const retry = () => {
    setError("");
    loadOverview();
  };

  const attention = overview?.attention || [];
  const accounts = overview?.accounts || [];
  const sectionLoading = loading && !overview;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader title="Overview" description="What the router did in the last 24 hours and what needs attention.">
        <LiveLine live={live} loading={liveLoading} />
      </PageHeader>

      <AttentionSection items={attention} loading={sectionLoading} error={error} onRetry={retry} />

      <StatGrid data={overview} loading={sectionLoading} error={error} onRetry={retry} />

      <OverviewChart series={overview?.series} loading={sectionLoading} />

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <TopList title="Top models" rows={overview?.topModels} loading={sectionLoading} nameKey="model" emptyText="No model usage in the last 24 hours." />
        <TopList title="Top keys" rows={overview?.topKeys} loading={sectionLoading} nameKey="name" emptyText="No key usage in the last 24 hours." />
      </div>

      <NewModelsCard />

      <RecentEventsCard />

      <AccountsSection accounts={accounts} loading={sectionLoading} onOpenProviders={() => router.push("/dashboard/providers")} />

      <ProbesSection probes={overview?.probes} loading={sectionLoading} />
    </div>
  );
}
