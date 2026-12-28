"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Button, ConfirmModal, EmptyState, Skeleton, StatTile } from "@/shared/components/ui";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { formatCompact, formatInt, formatPercent, formatUsd } from "@/shared/utils/format";
import { cn } from "@/shared/utils/cn";
import { shareFetch } from "./api";
import { assignSlots } from "./colors";
import { KeyHeader, TopBar } from "./ShareHeader";
import ShareShell, { InvalidLink, ShareSkeleton } from "./ShareShell";
import ModelsCard from "./ModelsCard";
import SetupCard from "./SetupCard";
import RecentRequests from "./RecentRequests";
import { LimitsCard, TokenMixCard } from "./SideCards";

const UsageChart = dynamic(() => import("./UsageChart"), { ssr: false, loading: () => <Skeleton className="h-[340px] w-full" /> });

const LIVE_POLL_MS = 10 * 1000;
const REPORT_POLL_MS = 30 * 1000;

function Figures({ totals }) {
  const hitRate = totals.inputTokens ? totals.cachedTokens / totals.inputTokens : null;
  const tiles = [
    { label: "Requests", value: formatCompact(totals.requests), exact: formatInt(totals.requests), sub: "Completed" },
    { label: "Tokens", value: formatCompact(totals.tokens), exact: formatInt(totals.tokens), sub: `${formatCompact(totals.inputTokens)} in, ${formatCompact(totals.outputTokens)} out` },
    { label: "Cost", value: formatUsd(totals.cost), exact: `$${totals.cost}`, sub: "USD list price" },
    { label: "Cache hit rate", value: formatPercent(hitRate), exact: formatInt(totals.cachedTokens), sub: `${formatCompact(totals.cachedTokens)} cached` },
  ];
  return (
    <div className="grid grid-cols-2 gap-px border border-w-10 bg-w-10 lg:grid-cols-4">
      {tiles.map((tile) => (
        <StatTile key={tile.label} label={tile.label} value={<span title={tile.exact}>{tile.value}</span>} subtitle={tile.sub} className="border-0" />
      ))}
    </div>
  );
}

export default function SharePage() {
  const params = useParams();
  const id = typeof params?.id === "string" ? params.id : "";
  const [secret, setSecret] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState(null);
  const [usage, setUsage] = useState(null);
  const [live, setLive] = useState(null);
  const [slots, setSlots] = useState({});
  const [period, setPeriod] = useState("24h");
  const [updatedAt, setUpdatedAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [revealedKey, setRevealedKey] = useState("");
  const [newKey, setNewKey] = useState("");
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [busy, setBusy] = useState(false);
  const usageRequest = useRef(0);
  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    const readHash = () => {
      setSecret(window.location.hash.slice(1));
      setInvalid(false);
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  const attempt = useCallback(async (action) => {
    try {
      await action();
      setError("");
      return true;
    } catch (err) {
      if (err.invalid) setInvalid(true);
      else setError(err.message);
      return false;
    }
  }, []);

  const loadLive = useCallback(() => attempt(async () => {
    setLive(await shareFetch(id, secret, "live"));
    setUpdatedAt(Date.now());
  }), [attempt, id, secret]);

  const loadSummary = useCallback(() => attempt(async () => {
    setSummary(await shareFetch(id, secret, "summary"));
  }), [attempt, id, secret]);

  const loadUsage = useCallback(() => {
    usageRequest.current += 1;
    const request = usageRequest.current;
    return attempt(async () => {
      const data = await shareFetch(id, secret, `usage?period=${period}`);
      if (request !== usageRequest.current) return;
      setUsage(data);
      setSlots((previous) => assignSlots(previous, data.seriesModels));
    });
  }, [attempt, id, secret, period]);

  const loadReport = useCallback(() => {
    loadSummary();
    loadUsage();
  }, [loadSummary, loadUsage]);

  useEffect(() => {
    if (!secret) return undefined;
    const timer = setTimeout(() => {
      loadSummary();
      loadLive();
    }, 0);
    return () => clearTimeout(timer);
  }, [secret, loadSummary, loadLive]);

  useEffect(() => {
    if (!secret) return undefined;
    const timer = setTimeout(loadUsage, 0);
    return () => clearTimeout(timer);
  }, [secret, loadUsage]);

  const polling = Boolean(secret) && !invalid && !paused;
  useVisiblePolling(loadLive, LIVE_POLL_MS, polling);
  useVisiblePolling(loadReport, REPORT_POLL_MS, polling);

  const fetchKey = async () => (await shareFetch(id, secret, "key")).key;

  const runKeyAction = async (action) => {
    setBusy(true);
    await attempt(action);
    setBusy(false);
  };

  const toggleReveal = () => {
    if (revealedKey) setRevealedKey("");
    else runKeyAction(async () => setRevealedKey(await fetchKey()));
  };

  const copyKey = () => runKeyAction(async () => copy(revealedKey || await fetchKey(), "key"));

  const regenerate = () => runKeyAction(async () => {
    try {
      const data = await shareFetch(id, secret, "regenerate", { method: "POST" });
      setNewKey(data.key);
      setRevealedKey("");
      setSummary((previous) => ({ ...previous, maskedKey: data.maskedKey }));
    } finally {
      setConfirmRegen(false);
    }
  });

  if (invalid || secret === "") return <InvalidLink />;
  if ((!summary || !usage) && !error) return <ShareSkeleton />;

  const limits = summary?.limits || [];
  const hasUsage = usage?.totals.requests > 0;
  const stale = usage && usage.period !== period;

  return (
    <ShareShell>
      <TopBar inFlight={live?.inFlight || 0} updatedAt={updatedAt} paused={paused} onTogglePause={() => setPaused((value) => !value)} />
      {summary ? (
        <KeyHeader
          summary={summary}
          revealedKey={revealedKey}
          copied={copied === "key"}
          busy={busy}
          period={period}
          onPeriod={setPeriod}
          onReveal={toggleReveal}
          onCopy={copyKey}
          onRegenerate={() => setConfirmRegen(true)}
        />
      ) : null}

      {error ? (
        <div role="alert" className="flex items-center justify-between gap-3 border border-warning/30 bg-warning-soft px-4 py-2 text-[13px] text-warning">
          {error}
          <Button size="xs" variant="secondary" onClick={() => { loadReport(); loadLive(); }}>Retry</Button>
        </div>
      ) : null}

      {newKey ? (
        <div className="flex flex-col gap-3 border border-highlight/25 bg-highlight-soft px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-foreground">New key created. The old key no longer works, so update your apps.</p>
            <code className="break-all font-mono text-[12px] text-w-90">{newKey}</code>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" icon={copied === "new" ? "check" : "content_copy"} onClick={() => copy(newKey, "new")}>{copied === "new" ? "Copied" : "Copy"}</Button>
            <Button size="sm" variant="ghost" onClick={() => setNewKey("")}>Done</Button>
          </div>
        </div>
      ) : null}

      {summary && secret && (
        <SetupCard key={`${id}:${secret}`} id={id} secret={secret} maskedKey={summary.maskedKey} busy={busy} fetchKey={fetchKey} onInvalid={setInvalid} />
      )}

      {usage ? (
        <div aria-busy={stale} className={cn("flex flex-col gap-6 transition-opacity", stale && "opacity-50")}>
          <Figures totals={usage.totals} />
          {hasUsage ? (
            <UsageChart usage={usage} slots={slots} />
          ) : (
            <EmptyState icon="bar_chart" title="No usage in this period" description="Choose a longer period, or send a request with this key." />
          )}
          {hasUsage || limits.length ? (
            <div className="grid items-start gap-6 lg:grid-cols-3">
              {hasUsage ? <div className="min-w-0 lg:col-span-2"><ModelsCard usage={usage} slots={slots} /></div> : null}
              <div className="flex min-w-0 flex-col gap-6">
                {limits.length ? <LimitsCard limits={limits} nowMs={updatedAt} /> : null}
                {hasUsage ? <TokenMixCard totals={usage.totals} /> : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {live ? <RecentRequests rows={live.recent} /> : null}

      <ConfirmModal
        isOpen={confirmRegen}
        onClose={() => { if (!busy) setConfirmRegen(false); }}
        onConfirm={regenerate}
        title="Regenerate key"
        message="The current key stops working at once. Every app that uses it needs the new key."
        confirmText="Regenerate key"
        loading={busy}
      />
    </ShareShell>
  );
}
