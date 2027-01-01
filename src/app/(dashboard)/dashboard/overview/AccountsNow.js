"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, EmptyState, Skeleton, Tooltip } from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";
import useComboStatus from "@/shared/hooks/useComboStatus";
import { fetchJson } from "@/shared/services/clientFetchCache";
import { agentsByAccount } from "@/shared/utils/agentCounts";
import { cn } from "@/shared/utils/cn";
import { formatAgo, formatDateTime, formatInt, formatPercent, formatTime } from "@/shared/utils/format";

const QUOTA_PROVIDERS = new Set(["opencode-go"]);
const QUOTA_REFRESH_MS = 5 * 60 * 1000;
const LOW_PLAN = 15;
const STATE = {
  ok: { variant: "highlight", dot: true, label: "OK" },
  degraded: { variant: "warning", dot: true, label: "Some errors" },
  failing: { variant: "danger", dot: true, label: "Failing" },
  idle: { variant: "default", dot: true, label: "Idle" },
  off: { variant: "default", dot: false, label: "Off" },
  scheduled: { variant: "default", dot: false, label: "Off hours" },
};
const QUIET = new Set(["idle", "off"]);

function useQuotas(accounts) {
  const [quotas, setQuotas] = useState({});
  const key = (accounts || []).filter((a) => a.active && QUOTA_PROVIDERS.has(a.provider)).map((a) => a.connectionId).sort().join(",");

  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      for (const id of key.split(",")) {
        fetchJson(`/api/usage/${id}`, { ttl: QUOTA_REFRESH_MS }).then((data) => {
          const windows = Object.entries(data?.quotas || {}).filter(([, q]) => typeof q?.remainingPercentage === "number");
          if (!alive || !windows.length) return;
          const [name, tightest] = windows.sort(([, a], [, b]) => a.remainingPercentage - b.remainingPercentage)[0];
          setQuotas((prev) => ({ ...prev, [id]: { left: tightest.remainingPercentage, resetAt: tightest.resetAt, window: name.toLowerCase() } }));
        }).catch(() => {});
      }
    };
    load();
    const timer = window.setInterval(load, QUOTA_REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [key]);

  return quotas;
}

function AgentsCell({ agents }) {
  const running = agents?.running || 0;
  const max = agents?.max || null;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className={cn("w-14 shrink-0 font-mono text-[13px]", running ? "text-foreground" : "text-faint")}>
        {max ? `${running} of ${max}` : running}
      </span>
      {max ? (
        <span aria-hidden="true" className="flex h-1.5 w-24 gap-px">
          {Array.from({ length: Math.min(max, 16) }, (_, i) => (
            <span key={i} className={cn("min-w-0 flex-1", i < running ? "bg-highlight" : "bg-w-10")} />
          ))}
        </span>
      ) : running ? <span className="text-[12px] text-muted">no limit</span> : null}
    </div>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7];

function PlanCell({ plan }) {
  if (!plan) return <span className="text-faint">-</span>;
  const low = plan.left <= LOW_PLAN;
  return (
    <Tooltip text={plan.resetAt ? `Resets ${formatDateTime(plan.resetAt)}` : "No reset time known"}>
      <span className={cn("whitespace-nowrap font-mono text-[13px]", low ? "text-warning" : "text-w-90")}>
        {Math.round(plan.left)}% <span className="font-sans text-[12px] text-muted">{plan.window}</span>
      </span>
    </Tooltip>
  );
}

function StateCell({ account }) {
  const config = STATE[account.state] || STATE.idle;
  const badge = <Badge variant={config.variant} dot={config.dot}>{config.label}</Badge>;
  const text = account.lastErrorAt
    ? `Last error: ${account.lastErrorLabel || "unknown"}, ${formatAgo(account.lastErrorAt)} (${formatTime(account.lastErrorAt)})`
    : account.scheduleLabel;
  return text ? <Tooltip text={text}>{badge}</Tooltip> : badge;
}

function AccountName({ account }) {
  const provider = account.providerName || account.provider;
  return (
    <Link href={`/dashboard/providers/${encodeURIComponent(account.provider || "")}`} className="group flex min-w-0 items-center gap-2.5">
      <ProviderIcon providerId={account.provider} alt={provider} size={20} className="max-h-5 max-w-5 shrink-0 object-contain" fallbackText={provider.slice(0, 2).toUpperCase()} />
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-foreground group-hover:underline">{account.name || account.connectionId}</span>
        <span className="block truncate text-[12px] text-muted">{provider}</span>
      </span>
    </Link>
  );
}

export default function AccountsNow({ accounts, plans, probes, live, loading }) {
  const status = useComboStatus();
  const quotas = useQuotas(accounts);
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(() => {
    const agents = agentsByAccount(status);
    const speed = new Map((live || []).map((a) => [a.connectionId, a.medianTps]));
    const probed = new Map((probes || []).map((p) => [p.connectionId, p.tps]));
    const weekly = new Map((plans || []).filter((p) => typeof p.weeklyUsed === "number").map((p) => [p.connectionId, { left: Math.max(0, 100 - p.weeklyUsed), resetAt: p.weeklyResetAt, window: "weekly" }]));
    return (accounts || []).map((account) => ({
      ...account,
      agents: agents.get(account.connectionId) || null,
      tps: speed.get(account.connectionId) || probed.get(account.connectionId) || null,
      plan: weekly.get(account.connectionId) || quotas[account.connectionId] || null,
    })).sort((a, b) => (b.agents?.running || 0) - (a.agents?.running || 0) || b.requests - a.requests);
  }, [accounts, status, live, probes, plans, quotas]);

  const inUse = rows.filter((row) => !QUIET.has(row.state) || row.agents?.running);
  const quiet = rows.length - inUse.length;
  const shown = showAll || !inUse.length ? rows : inUse;
  const running = rows.reduce((sum, row) => sum + (row.agents?.running || 0), 0);

  return (
    <Card
      title={running ? `Accounts - ${running} ${running === 1 ? "agent" : "agents"} running` : "Accounts"}
      padding="none"
      className="min-w-0"
      action={!loading && inUse.length > 0 && quiet > 0 ? (
        <Button variant="ghost" size="xs" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}>
          {showAll ? "Hide unused" : `Show ${quiet} unused`}
        </Button>
      ) : null}
    >
      {loading ? (
        <div className="flex flex-col divide-y divide-w-5" role="status" aria-busy="true">
          <span className="sr-only">Loading accounts</span>
          {SKELETON_ROWS.map((i) => (
            <div key={i} className="flex h-[88px] flex-col justify-center gap-3 px-4 md:h-[52px] md:flex-row md:items-center md:justify-start">
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-5 shrink-0" />
                <div className="flex flex-col gap-1.5"><Skeleton className="h-3 w-40" /><Skeleton className="h-2.5 w-24" /></div>
              </div>
              <Skeleton className="h-3 w-28 md:ml-auto" />
            </div>
          ))}
        </div>
      ) : !shown.length ? (
        <EmptyState icon="dns" title="No accounts yet" description="Connect a provider and its accounts show up here." />
      ) : (
        <>
          <table className="ui-table hidden md:table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Agents now</th>
                <th className="text-right">Speed</th>
                <th className="text-right">Plan left</th>
                <th className="text-right">Requests, 24 h</th>
                <th className="text-right">Errors</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.connectionId}>
                  <td className="max-w-[260px]"><AccountName account={row} /></td>
                  <td><AgentsCell agents={row.agents} /></td>
                  <td className="whitespace-nowrap text-right font-mono text-[13px]">
                    {row.tps ? <>{formatInt(Math.round(row.tps))} <span className="font-sans text-[12px] text-muted">tok/s</span></> : <span className="text-faint">-</span>}
                  </td>
                  <td className="text-right"><PlanCell plan={row.plan} /></td>
                  <td className="text-right font-mono text-[13px]">{formatInt(row.requests)}</td>
                  <td className={cn("text-right font-mono text-[13px]", row.errorRate >= 0.05 ? "text-danger" : row.errorRate >= 0.01 ? "text-warning" : "text-w-70")}>
                    {row.failed + row.requests > 0 ? formatPercent(row.errorRate) : "-"}
                  </td>
                  <td><StateCell account={row} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col divide-y divide-w-5 md:hidden">
            {shown.map((row) => (
              <li key={row.connectionId} className="flex min-w-0 flex-col gap-2 px-4 py-3">
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <AccountName account={row} />
                  <StateCell account={row} />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-w-70">
                  <AgentsCell agents={row.agents} />
                  {row.tps ? <span className="font-mono">{formatInt(Math.round(row.tps))} tok/s</span> : null}
                  {row.plan ? <PlanCell plan={row.plan} /> : null}
                  <span className="font-mono">{formatInt(row.requests)} req</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
