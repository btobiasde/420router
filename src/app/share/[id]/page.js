"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Badge, Button, Card, ConfirmModal, Crosshairs, EmptyState, PageHeader, BrandMark, SegmentedControl, Skeleton, StatTile } from "@/shared/components/ui";
import { resetInLabel } from "@/lib/access/limits.js";
import { fmtCompact, fmtInt } from "./format";

const TokensChart = dynamic(() => import("./TokensChart"), { ssr: false, loading: () => <Skeleton className="h-[180px] w-full" /> });

const PERIOD_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];
const POLL_INTERVAL_MS = 10000;
const PERIOD_LABELS = { day: "Daily", week: "Weekly", month: "Monthly" };

function fmtUsd(value) {
  const n = Number(value) || 0;
  const digits = n > 0 && n < 0.01 ? 4 : 2;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}

function fmtTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function ruleLabel(rule) {
  const period = PERIOD_LABELS[rule.period] || "Limit";
  if (rule.scope === "provider") return `${period} - ${rule.target}`;
  if (rule.scope === "model") return `${period} - ${rule.target}`;
  return `${period} - all usage`;
}

function barClass(pct) {
  if (pct >= 100) return "bg-danger";
  if (pct >= 80) return "bg-warning";
  return "bg-highlight";
}

async function shareFetch(id, secret, path, options = {}) {
  const res = await fetch(`/api/share/${encodeURIComponent(id)}/${path}`, {
    ...options,
    cache: "no-store",
    headers: {
      "X-Share-Secret": secret,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 404) {
    const error = new Error(body.message || "Invalid or revoked link");
    error.invalid = true;
    throw error;
  }
  if (!res.ok) throw new Error(body.message || "Request failed");
  return body.data;
}

function SectionLabel({ children, action }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{`// ${children}`}</h2>
      {action}
    </div>
  );
}

function Kpi({ label, value, sub }) {
  return (
    <div className="flex flex-col gap-1 bg-surface px-5 pb-5 pt-[18px]">
      <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{`// ${label}`}</span>
      <span className="font-mono text-[26px] font-normal leading-tight tracking-[0.02em] text-w-80">{value}</span>
      <span className="text-[13px] text-label">{sub}</span>
    </div>
  );
}

function ShareSkeleton() {
  return (
    <div className="dark min-h-[100dvh] bg-page text-foreground">
      <main className="mx-auto flex w-full max-w-[1080px] flex-col gap-10 px-4 py-8 sm:px-12 sm:py-12">
        <div className="flex items-center gap-2.5"><BrandMark className="size-4 text-foreground" /><span className="ui-display text-[16px] leading-6 tracking-[-0.025em] text-foreground">420router</span></div>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3 border border-w-10 bg-surface px-5 py-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-5 w-96 max-w-full" />
          </div>
          <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-4 w-32" />
              </div>
            ))}
          </div>
          <div className="border border-w-10 bg-surface">
            <div className="flex h-11 items-center border-b border-w-8 px-4">
              <Skeleton className="h-3 w-24" />
            </div>
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="flex h-11 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-20" />
                <Skeleton className="ml-auto h-3 w-16" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

function StatusScreen({ label, message }) {
  return (
    <div className="dark flex min-h-[100dvh] items-center justify-center bg-page px-4 text-foreground">
      <div className="ui-empty flex w-full max-w-md flex-col items-center gap-3 px-8 py-10 text-center">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{`// ${label}`}</span>
        <p className="text-[13px] text-foreground">{message}</p>
      </div>
    </div>
  );
}

function ProgressBar({ pct }) {
  const width = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div className="h-1.5 w-full overflow-hidden bg-surface-3">
      <div className={`h-full ${barClass(width)}`} style={{ width: `${width}%` }} />
    </div>
  );
}

export default function SharePage() {
  const params = useParams();
  const id = typeof params?.id === "string" ? params.id : "";

  const [secret, setSecret] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const [summary, setSummary] = useState(null);
  const [usage, setUsage] = useState(null);
  const [live, setLive] = useState(null);
  const [period, setPeriod] = useState("today");

  const [revealedKey, setRevealedKey] = useState("");
  const [newKey, setNewKey] = useState("");
  const [copiedKey, setCopiedKey] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const [paused, setPaused] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState("");

  const pollRef = useRef(null);

  useEffect(() => {
    const readHash = () => setSecret(window.location.hash ? window.location.hash.slice(1) : "");
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleError = useCallback((err) => {
    if (err?.invalid) {
      setInvalid(true);
      return;
    }
    setError(err?.message || "Request failed");
  }, []);

  const refreshAll = useCallback(async (periodArg) => {
    if (!id || !secret) return;
    const [summaryData, usageData, liveData] = await Promise.all([
      shareFetch(id, secret, "summary"),
      shareFetch(id, secret, `usage?period=${encodeURIComponent(periodArg)}`),
      shareFetch(id, secret, "live"),
    ]);
    setSummary(summaryData);
    setUsage(usageData);
    setLive(liveData);
    setLastUpdatedAt(Date.now());
    setError("");
  }, [id, secret]);

  useEffect(() => {
    if (!id || !secret) return undefined;
    let cancelled = false;
    setLoading(true);
    refreshAll("today")
      .catch((err) => { if (!cancelled) handleError(err); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, secret, refreshAll, handleError]);

  useEffect(() => {
    if (!id || !secret || invalid || usage?.period === period) return undefined;
    let cancelled = false;
    shareFetch(id, secret, `usage?period=${encodeURIComponent(period)}`)
      .then((data) => { if (!cancelled) setUsage(data); })
      .catch((err) => { if (!cancelled) handleError(err); });
    return () => { cancelled = true; };
  }, [id, secret, period, invalid, usage?.period, handleError]);

  useEffect(() => {
    if (!id || !secret || invalid || paused) {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return undefined;
    }
    pollRef.current = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      refreshAll(period).catch(handleError);
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [id, secret, invalid, paused, period, refreshAll, handleError]);

  async function revealKey() {
    if (busyAction) return;
    if (revealedKey) {
      setRevealedKey("");
      setCopiedKey(false);
      return;
    }
    setBusyAction("reveal");
    try {
      const data = await shareFetch(id, secret, "key");
      setRevealedKey(data.key || "");
      setCopiedKey(false);
      setError("");
    } catch (err) {
      handleError(err);
    } finally {
      setBusyAction("");
    }
  }

  async function copyFullKey() {
    try {
      let value = revealedKey || newKey;
      if (!value) {
        const data = await shareFetch(id, secret, "key");
        value = data.key || "";
        setRevealedKey(value);
      }
      await navigator.clipboard.writeText(value);
      setCopiedKey(true);
      setError("");
    } catch (err) {
      if (err?.invalid) setInvalid(true);
      else setError("Copy failed");
    }
  }

  async function copyNewKey() {
    try {
      await navigator.clipboard.writeText(newKey);
      setCopiedKey(true);
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  async function regenerateKey() {
    if (regenerating) return;
    setRegenerating(true);
    try {
      const data = await shareFetch(id, secret, "regenerate", { method: "POST" });
      setNewKey(data.key || "");
      setRevealedKey("");
      setCopiedKey(false);
      setConfirmRegen(false);
      setError("");
      await refreshAll(period);
    } catch (err) {
      setConfirmRegen(false);
      handleError(err);
    } finally {
      setRegenerating(false);
    }
  }

  if (invalid) return <StatusScreen label="LINK" message="This link is invalid or has been revoked." />;
  if (secret === null) return <ShareSkeleton />;
  if (secret === "") return <StatusScreen label="LINK" message="This link is invalid or has been revoked." />;
  if (loading && !summary) return <ShareSkeleton />;

  const totals = usage?.totals || { requests: 0, inputTokens: 0, outputTokens: 0, tokens: 0, cost: 0 };
  const models = usage?.models || [];
  const series = usage?.series || [];
  const limits = summary?.limits || [];
  const recent = live?.recent || [];
  const agoSeconds = lastUpdatedAt ? Math.max(0, Math.floor((nowMs - lastUpdatedAt) / 1000)) : 0;

  return (
    <div className="dark min-h-[100dvh] bg-page text-foreground">
      <main className="mx-auto flex w-full max-w-[1080px] flex-col gap-10 px-4 py-8 sm:px-12 sm:py-12">
        <div className="flex items-center gap-2.5"><BrandMark className="size-4 text-foreground" /><span className="ui-display text-[16px] leading-6 tracking-[-0.025em] text-foreground">420router</span></div>
        <PageHeader
          title={summary?.name || "API key"}
          description="Usage and live activity for this API key."
          actions={
            <>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={revealedKey ? "visibility_off" : "visibility"}
                loading={busyAction === "reveal"}
                onClick={revealKey}
              >
                {revealedKey ? "Hide" : "Reveal"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={copiedKey ? "check" : "content_copy"}
                onClick={copyFullKey}
              >
                {copiedKey ? "Copied" : "Copy"}
              </Button>
              <Button type="button" size="sm" variant="secondary" icon="refresh" onClick={() => setConfirmRegen(true)}>
                Regenerate key
              </Button>
            </>
          }
        />

        {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}

        <div className="flex flex-col gap-6">
          <Card padding="none">
            <div className="flex flex-col gap-2 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// API KEY</span>
                <Badge variant={summary?.isActive ? "success" : "neutral"} size="sm" dot>
                  {summary?.isActive ? "Active" : "Inactive"}
                </Badge>
              </div>
              <code className="break-all font-mono text-[14px] text-foreground">
                {revealedKey || summary?.maskedKey || ""}
              </code>
              {newKey ? (
                <div className="mt-2 flex flex-col gap-2 border border-w-10 bg-surface-2 p-4">
                  <p className="text-[12px] text-foreground">
                    New key generated. The previous key stops working immediately. Copy this key now, it is shown only once.
                  </p>
                  <code className="break-all font-mono text-[12px] text-foreground">{newKey}</code>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      icon={copiedKey ? "check" : "content_copy"}
                      onClick={copyNewKey}
                    >
                      {copiedKey ? "Copied" : "Copy new key"}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setNewKey("")}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </Card>

          <section className="flex flex-col gap-4">
            <SectionLabel
              action={
                <SegmentedControl options={PERIOD_OPTIONS} value={period} onChange={setPeriod} size="sm" />
              }
            >
              USAGE
            </SectionLabel>

            <div className="relative grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-3">
              <Crosshairs corners={["tl", "br"]} />
              <Kpi label="Requests" value={fmtInt(totals.requests)} sub="In selected period" />
              <Kpi label="Tokens" value={fmtCompact(totals.tokens)} sub={`${fmtInt(totals.inputTokens)} in / ${fmtInt(totals.outputTokens)} out`} />
              <Kpi label="Cost" value={fmtUsd(totals.cost)} sub="USD list price" />
            </div>

            {period !== "today" ? (
              <Card padding="sm" title="Tokens per day">
                <TokensChart data={series} />
              </Card>
            ) : null}

            <Card padding="none" title="Models">
              {models.length ? (
                <div className="overflow-x-auto">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th className="text-right">Requests</th>
                        <th className="text-right">Input tokens</th>
                        <th className="text-right">Output tokens</th>
                        <th className="text-right">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map((row) => (
                        <tr key={`${row.model}|${row.provider || ""}`}>
                          <td>
                            <div className="flex flex-col">
                              <span className="font-mono text-[12px] text-foreground">{row.model}</span>
                              {row.provider ? <span className="text-[11px] text-muted">{row.provider}</span> : null}
                            </div>
                          </td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtInt(row.requests)}</td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtInt(row.inputTokens)}</td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtInt(row.outputTokens)}</td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtUsd(row.cost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState icon="bar_chart" title="No usage" description="No usage in this period." />
              )}
            </Card>
          </section>

          <section className="flex flex-col gap-4">
            <SectionLabel
              action={
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-muted">
                    {lastUpdatedAt ? `Updated ${agoSeconds}s ago` : "Not updated yet"}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    icon={paused ? "play_arrow" : "pause"}
                    onClick={() => setPaused((value) => !value)}
                  >
                    {paused ? "Resume" : "Pause"}
                  </Button>
                </div>
              }
            >
              LIVE
            </SectionLabel>

            <div className="relative">
              <Crosshairs corners={["tl", "br"]} />
              <StatTile
                label="In flight now"
                value={
                  <span className="flex items-center gap-2">
                    <span className={`size-2 ${(live?.inFlight || 0) > 0 ? "bg-highlight" : "bg-surface-3"}`} />
                    {fmtInt(live?.inFlight || 0)}
                  </span>
                }
                subtitle={paused ? "Auto-refresh paused" : "Auto-refresh every 10s"}
              />
            </div>

            <Card padding="none" title="Last 20 requests">
              {recent.length ? (
                <div className="overflow-x-auto">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Model</th>
                        <th className="text-right">In</th>
                        <th className="text-right">Out</th>
                        <th className="text-right">Cost</th>
                        <th>Status</th>
                        <th className="text-right">Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recent.map((row, index) => (
                        <tr key={`${row.timestamp}|${row.model}|${index}`}>
                          <td className="whitespace-nowrap font-mono text-[12px] text-muted">{fmtTime(row.timestamp)}</td>
                          <td>
                            <div className="flex flex-col">
                              <span className="font-mono text-[12px] text-foreground">{row.model}</span>
                              {row.provider ? <span className="text-[11px] text-muted">{row.provider}</span> : null}
                            </div>
                          </td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtInt(row.inputTokens)}</td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtInt(row.outputTokens)}</td>
                          <td className="text-right font-mono text-[12px] text-foreground">{fmtUsd(row.cost)}</td>
                          <td>
                            <Badge variant={row.status === "ok" || row.status === "success" ? "success" : "warning"} size="sm" dot>
                              {row.status}
                            </Badge>
                          </td>
                          <td className="text-right font-mono text-[12px] text-muted">
                            {row.latencyMs != null ? `${fmtInt(row.latencyMs)} ms` : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState icon="monitor_heart" title="No requests yet" description="Requests made with this key show up here." />
              )}
            </Card>
          </section>

          <section className="flex flex-col gap-4">
            <SectionLabel>LIMITS</SectionLabel>
            {limits.length ? (
              <div className="grid grid-cols-1 gap-3">
                {limits.map((rule, index) => (
                  <div
                    key={`${rule.scope}|${rule.target}|${rule.period}|${index}`}
                    className="flex flex-col gap-2 border border-w-10 bg-surface px-5 py-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] text-foreground">{ruleLabel(rule)}</span>
                      <span className="font-mono text-[12px] text-muted">
                        {fmtUsd(rule.used)} / {fmtUsd(rule.amount)}
                      </span>
                    </div>
                    <ProgressBar pct={rule.pct} />
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="font-mono">{rule.pct}%</span>
                      <span>{rule.resetsAt ? resetInLabel(rule.resetsAt, nowMs) : ""}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon="speed" title="No spend limits" description="This key can spend without a limit." />
            )}
          </section>
        </div>
      </main>

      <ConfirmModal
        isOpen={confirmRegen}
        onClose={() => { if (!regenerating) setConfirmRegen(false); }}
        onConfirm={regenerateKey}
        title="Regenerate key"
        message="The current key stops working immediately. Apps using it must be updated."
        confirmText="Regenerate key"
        loading={regenerating}
      />
    </div>
  );
}
