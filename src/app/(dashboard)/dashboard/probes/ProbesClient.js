"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, Crosshairs, EmptyState, PageHeader, Pagination, SegmentedControl, Select, Skeleton, StatTile } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";

const REFRESH_MS = 30 * 1000;
const ALL = "__all__";
const WINDOWS = [
  { value: "day", label: "24H" },
  { value: "week", label: "7D" },
];
const CHART_HEIGHT = 180;
const ACCOUNT_COLORS = [
  "var(--color-highlight)",
  "var(--color-warning)",
  "var(--color-danger)",
  "var(--color-foreground)",
];

function isNum(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function accountColorAt(index) {
  return ACCOUNT_COLORS[((index % ACCOUNT_COLORS.length) + ACCOUNT_COLORS.length) % ACCOUNT_COLORS.length];
}

function fmtSpeed(v) {
  return isNum(v) ? v.toFixed(1) : "-";
}

function fmtTps(v) {
  return isNum(v) ? `${v.toFixed(1)} tok/s` : "-";
}

function fmtMs(ms) {
  if (!isNum(ms)) return "-";
  if (ms >= 60000) return `${(ms / 60000).toFixed(1)}m`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)}s`;
  return `${Math.round(ms)}ms`;
}

function fmtInt(n) {
  return isNum(n) ? Math.round(n).toLocaleString("en-US") : "-";
}

function fmtRate(percent) {
  return isNum(percent) ? `${percent.toFixed(1)}%` : "-";
}

function fmtAxis(v) {
  if (!isNum(v)) return "0";
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function fmtClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function fmtDayClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function niceMax(value) {
  if (!isNum(value) || value <= 1) return 1;
  const step = value >= 50 ? 10 : value >= 20 ? 5 : value >= 5 ? 2 : 1;
  return Math.ceil(value / step) * step;
}

function SpeedChart({ accounts, colors, windowKey }) {
  const [hover, setHover] = useState(null);
  const list = useMemo(() => accounts || [], [accounts]);

  const times = useMemo(() => {
    const seen = new Set();
    for (const a of list) {
      for (const p of a.series?.[windowKey] || []) if (p?.t) seen.add(p.t);
    }
    return [...seen].sort();
  }, [list, windowKey]);

  const series = useMemo(() => list.map((a, index) => {
    const byT = new Map((a.series?.[windowKey] || []).map((p) => [p.t, p]));
    const points = times.map((t) => byT.get(t) || null);
    return {
      connectionId: a.connectionId,
      accountName: a.accountName,
      color: colors?.[a.connectionId] || accountColorAt(index),
      points,
      hasValue: points.some((p) => p && isNum(p.tpsMedian)),
    };
  }), [list, times, windowKey, colors]);

  const count = times.length;
  const max = Math.max(1, ...series.flatMap((s) => s.points.map((p) => (p && isNum(p.tpsMedian) ? p.tpsMedian : 0))));
  const yMax = niceMax(max);
  const ticks = [yMax, yMax * 0.75, yMax * 0.5, yMax * 0.25, 0];
  const xAt = (i) => ((i + 0.5) / Math.max(1, count)) * 100;
  const yAt = (v) => 100 - Math.min(100, Math.max(0, (v / yMax) * 100));
  const visible = series.filter((s) => s.hasValue);

  const hoverIndex = hover !== null && hover >= 0 && hover < count ? hover : null;
  const hoverTime = hoverIndex !== null ? times[hoverIndex] : null;
  const hoverValues = hoverIndex !== null
    ? series.map((s) => ({ ...s, value: s.points[hoverIndex]?.tpsMedian ?? null }))
    : [];
  const announcement = hoverTime
    ? `${fmtDayClock(hoverTime)}: ${hoverValues.map((s) => `${s.accountName} ${fmtTps(s.value)}`).join(", ")}`
    : "";

  function moveHover(next) {
    if (!count) return;
    setHover(Math.max(0, Math.min(count - 1, next)));
  }

  function handleMove(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !count) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setHover(Math.min(count - 1, Math.floor(ratio * count)));
  }

  function handleKeyDown(event) {
    if (!count) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveHover(hover === null ? count - 1 : hover + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveHover(hover === null ? 0 : hover - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveHover(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveHover(count - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setHover(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
        <span>Median tok/s - {windowKey === "day" ? "24 hours, 5-minute steps" : "7 days, 15-minute steps"}</span>
        <span className="text-w-70">max {fmtTps(max)}</span>
      </div>
      {series.length ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-2 font-mono text-[11px] text-w-70" aria-label="Legend">
          {series.map((s) => (
            <span key={s.connectionId} className="inline-flex min-w-0 items-center gap-1.5">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-none" style={{ backgroundColor: s.color }} />
              <span className="truncate">{s.accountName}</span>
            </span>
          ))}
        </div>
      ) : null}
      <div className="relative flex gap-2">
        <div
          className="flex w-9 shrink-0 flex-col justify-between text-right font-mono text-[10px] leading-none text-w-70"
          style={{ height: CHART_HEIGHT }}
          aria-hidden="true"
        >
          {ticks.map((t, i) => <span key={i}>{fmtAxis(t)}</span>)}
        </div>
        <div
          className="relative min-w-0 flex-1 border border-w-10 bg-background"
          style={{ height: CHART_HEIGHT }}
          onMouseMove={handleMove}
          onMouseLeave={() => setHover(null)}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (hover === null && count) setHover(count - 1); }}
          onBlur={() => setHover(null)}
          tabIndex={0}
          role="img"
          aria-label={`Median output tokens per second per account over ${windowKey === "day" ? "the last 24 hours in 5-minute steps" : "the last 7 days in 15-minute steps"}. Use left and right arrow keys to inspect times.`}
        >
          <svg className="h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {[0, 25, 50, 75, 100].map((y) => (
              <line key={y} x1="0" x2="100" y1={y} y2={y} stroke="currentColor" strokeOpacity={y === 0 || y === 100 ? "0.14" : "0.08"} strokeWidth="0.4" vectorEffect="non-scaling-stroke" />
            ))}
            {visible.map((s) => {
              let path = "";
              let open = false;
              const dots = [];
              s.points.forEach((p, i) => {
                if (!p || !isNum(p.tpsMedian)) { open = false; return; }
                const x = xAt(i);
                const y = yAt(p.tpsMedian);
                path += `${open ? "L" : "M"}${x.toFixed(3)},${y.toFixed(3)}`;
                open = true;
                const prev = i > 0 ? s.points[i - 1] : null;
                const next = i < s.points.length - 1 ? s.points[i + 1] : null;
                if (!(prev && isNum(prev.tpsMedian)) && !(next && isNum(next.tpsMedian))) {
                  dots.push(`M${x.toFixed(3)},${y.toFixed(3)}L${(x + 0.01).toFixed(3)},${y.toFixed(3)}`);
                }
              });
              return (
                <g key={s.connectionId}>
                  {path ? (
                    <path d={path} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  ) : null}
                  {dots.map((d, i) => (
                    <path key={i} d={d} fill="none" stroke={s.color} strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  ))}
                </g>
              );
            })}
            {hoverIndex !== null ? (
              <line x1={xAt(hoverIndex)} x2={xAt(hoverIndex)} y1="0" y2="100" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            ) : null}
          </svg>
          {!visible.length ? (
            <div className="absolute inset-0 flex items-center justify-center font-mono text-[11px] text-w-70">No OpenScale probes in this window</div>
          ) : null}
        </div>
      </div>
      <div className="flex items-center justify-between pt-1.5 font-mono text-[11px] text-w-70">
        <span>{times.length ? fmtDayClock(times[0]) : "-"}</span>
        <span>{times.length ? fmtDayClock(times[times.length - 1]) : "-"}</span>
      </div>
      <div className="flex min-h-[20px] flex-wrap items-center gap-x-3 gap-y-1 pt-1 font-mono text-[11px] text-w-70">
        {hoverTime ? (
          <>
            <span className="text-foreground">{fmtDayClock(hoverTime)}</span>
            {hoverValues.map((s) => (
              <span key={s.connectionId} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-none" style={{ backgroundColor: s.color }} />
                <span className="text-muted">{s.accountName}</span>
                <span className="text-foreground">{fmtTps(s.value)}</span>
              </span>
            ))}
          </>
        ) : null}
      </div>
      <div aria-live="polite" className="sr-only">{announcement}</div>
    </div>
  );
}

function SummaryTiles({ accounts, colors, windowKey }) {
  const label = windowKey === "day" ? "24H" : "7D";
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {accounts.map((a, index) => {
        const summary = windowKey === "day" ? a.day : a.week;
        const color = colors?.[a.connectionId] || accountColorAt(index);
        const last = a.last;
        return (
          <section key={a.connectionId} className="flex min-w-0 flex-col gap-1.5" aria-label={`${a.accountName} summary`}>
            <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-none" style={{ backgroundColor: color }} />
              <span className="truncate">{a.accountName}</span>
              <span className="truncate normal-case tracking-normal text-faint">{a.model}</span>
            </div>
            <div className="relative grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
              <Crosshairs />
              <StatTile
                label="Median tok/s"
                value={fmtSpeed(summary?.tpsMedian)}
                subtitle={`${label} - p10 ${fmtSpeed(summary?.tpsP10)} - p90 ${fmtSpeed(summary?.tpsP90)}`}
                active
                className="min-w-0"
              />
              <StatTile
                label="TTFT p50"
                value={fmtMs(summary?.ttftP50)}
                subtitle={`p90 ${fmtMs(summary?.ttftP90)} - total p50 ${fmtMs(summary?.totalP50)}`}
                className="min-w-0"
              />
              <StatTile
                label="Success rate"
                value={fmtRate(summary?.successRate)}
                subtitle={`${fmtInt(summary?.failed)} failed - ${fmtInt(summary?.busy)} busy of ${fmtInt(summary?.count)}`}
                className="min-w-0"
              />
              <StatTile
                label="Last probe"
                value={last ? fmtTps(last.tps) : "-"}
                subtitle={
                  last ? (
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <StatusBadge row={last} />
                      <span className="font-mono text-[11px] text-muted">{fmtClock(last.timestamp)}</span>
                    </span>
                  ) : (
                    "No probe yet"
                  )
                }
                className="min-w-0"
              />
            </div>
          </section>
        );
      })}
    </div>
  );
}

function StatusBadge({ row }) {
  if (!row) return <Badge>-</Badge>;
  if (row.ok) return <Badge variant="success">OK</Badge>;
  if (row.status === "busy") return <Badge variant="warning" title={row.error || undefined}>busy</Badge>;
  return <Badge variant="error" title={row.error || undefined}>{row.status || "error"}</Badge>;
}

function AccountTable({ accounts }) {
  if (!accounts?.length) {
    return <div className="px-4 py-6 text-center font-mono text-[11px] text-w-70">No OpenScale probes yet. The next automatic run is within a minute.</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[880px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-w-10 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
            <th className="px-4 py-2 font-medium">Account</th>
            <th className="px-4 py-2 font-medium">Last probe</th>
            <th className="px-4 py-2 text-right font-medium">Last tok/s</th>
            <th className="px-4 py-2 text-right font-medium">24H median</th>
            <th className="px-4 py-2 text-right font-medium">24H p10</th>
            <th className="px-4 py-2 text-right font-medium">24H TTFT p50</th>
            <th className="px-4 py-2 text-right font-medium">7D median</th>
            <th className="px-4 py-2 text-right font-medium">7D p10</th>
            <th className="px-4 py-2 text-right font-medium">Probes 24H</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.connectionId} className="border-b border-w-10 last:border-0 hover:bg-w-2">
              <td className="px-4 py-2">
                <div className="font-medium text-foreground">{a.accountName}</div>
                <div className="font-mono text-[11px] text-w-70">{a.model}</div>
              </td>
              <td className="px-4 py-2">
                <div className="flex items-center gap-2">
                  <StatusBadge row={a.last} />
                  <span className="font-mono text-[11px] text-w-70">{a.last ? fmtClock(a.last.timestamp) : "-"}</span>
                </div>
                {a.last && !a.last.ok && a.last.error ? (
                  <div className={cn("mt-0.5 max-w-[260px] truncate font-mono text-[11px]", a.last.status === "busy" ? "text-warning" : "text-danger")} title={a.last.error}>{a.last.error}</div>
                ) : null}
              </td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.last?.tps)}</td>
              <td className="px-4 py-2 text-right font-mono font-medium text-highlight">{fmtTps(a.day?.tpsMedian)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.day?.tpsP10)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(a.day?.ttftP50)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.week?.tpsMedian)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtTps(a.week?.tpsP10)}</td>
              <td className="px-4 py-2 text-right font-mono">
                {fmtInt(a.day?.ok)}
                {a.day?.failed ? <span className="text-danger"> ({fmtInt(a.day.failed)} failed)</span> : null}
                {a.day?.busy ? <span className="text-warning"> ({fmtInt(a.day.busy)} busy)</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RecentTable({ recent }) {
  if (!recent?.length) {
    return <div className="px-4 py-6 text-center font-mono text-[11px] text-w-70">No OpenScale probes yet.</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-w-10 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
            <th className="px-4 py-2 font-medium">Time</th>
            <th className="px-4 py-2 font-medium">Account</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 text-right font-medium">tok/s</th>
            <th className="px-4 py-2 text-right font-medium">TTFT</th>
            <th className="px-4 py-2 text-right font-medium">Generation</th>
            <th className="px-4 py-2 text-right font-medium">Total</th>
            <th className="px-4 py-2 text-right font-medium">Output tokens</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((r) => (
            <tr key={r.id} className="border-b border-w-10 last:border-0 hover:bg-w-2">
              <td className="px-4 py-2 font-mono text-[11px] text-w-70">{fmtDayClock(r.timestamp)}</td>
              <td className="px-4 py-2">{r.accountName}</td>
              <td className="px-4 py-2"><StatusBadge row={r} /></td>
              <td className={cn("px-4 py-2 text-right font-mono", r.ok && "font-medium text-highlight")}>{fmtTps(r.tps)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(r.ttftMs)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(r.genMs)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtMs(r.totalMs)}</td>
              <td className="px-4 py-2 text-right font-mono">{fmtInt(r.outputTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ProbesClient() {
  const [data, setData] = useState(null);
  const [accountList, setAccountList] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [windowKey, setWindowKey] = useState("day");
  const [account, setAccount] = useState(ALL);
  const [running, setRunning] = useState(false);
  const [runMessage, setRunMessage] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/probes", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to load probes");
      setData(json.data);
      setAccountList(json.data?.accounts || []);
      setError("");
    } catch (e) {
      setError(e.message || "Failed to load probes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useVisiblePolling(load, REFRESH_MS);

  async function runNow() {
    setRunning(true);
    setRunMessage("");
    try {
      const res = await fetch("/api/probes/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(account === ALL ? {} : { connectionId: account }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Probe run failed");
      setRunMessage(json.message || "Probe run finished");
      await load();
    } catch (e) {
      setRunMessage(e.message || "Probe run failed");
    } finally {
      setRunning(false);
    }
  }

  const accountOptions = useMemo(() => {
    const list = accountList.map((a) => ({ value: a.connectionId, label: a.accountName }));
    return [{ value: ALL, label: "All accounts" }, ...list];
  }, [accountList]);

  const accountColors = useMemo(() => {
    const map = {};
    accountList.forEach((a, index) => { map[a.connectionId] = accountColorAt(index); });
    return map;
  }, [accountList]);

  const accounts = useMemo(() => {
    const list = data?.accounts || [];
    return account === ALL ? list : list.filter((a) => a.connectionId === account);
  }, [data, account]);

  const recentAll = useMemo(() => {
    const list = data?.recent || [];
    return account === ALL ? list : list.filter((r) => r.connectionId === account);
  }, [data, account]);

  const recent = useMemo(() => {
    const start = (page - 1) * pageSize;
    return recentAll.slice(start, start + pageSize);
  }, [recentAll, page, pageSize]);

  const runner = data?.runner;
  const host = data?.host;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Probes"
        description="OpenScale single-stream speed probe: a short prompt once per minute and account, with time to first token and output tokens per second."
        actions={
          <>
            <SegmentedControl options={WINDOWS} value={windowKey} onChange={setWindowKey} size="sm" />
            <Button variant="secondary" size="sm" onClick={runNow} loading={running}>
              Run now
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-[260px]">
            <Select aria-label="Filter by account" options={accountOptions} value={account} onChange={(e) => { setAccount(e.target.value); setPage(1); }} placeholder="All accounts" />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-w-70" title={host ? `Host load ${host.load1} / ${host.load5} / ${host.load15} on ${host.cpus} cores - router cpu ${host.router?.cpuPct ?? "-"}%` : undefined}>
            <span>Every {runner?.intervalMs ? Math.round(runner.intervalMs / 1000) : 60}s</span>
            <span>Last run {runner?.lastRunAt ? fmtClock(runner.lastRunAt) : "-"}</span>
            {runMessage ? <span className="text-foreground">{runMessage}</span> : null}
          </div>
        </div>
      </PageHeader>

      {error ? (
        <div className="border border-danger/30 bg-danger-soft px-4 py-2 text-[13px] text-danger" role="alert">{error}</div>
      ) : null}

      {loading && !data ? (
        <div className="flex flex-col gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((j) => (
                <div key={j} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-7 w-16" />
                  <Skeleton className="h-3 w-28" />
                </div>
              ))}
            </div>
          ))}
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : !data ? (
        <EmptyState icon="speed" title="No probe data" description="The probe runner starts with the router and probes every active OpenScale account once a minute." />
      ) : !accounts.length ? (
        <EmptyState icon="speed" title="No OpenScale probes yet" description="The runner sends one short prompt per minute and active OpenScale account. Values appear here after the first run." />
      ) : (
        <>
          <SummaryTiles accounts={accounts} colors={accountColors} windowKey={windowKey} />
          <Card padding="md">
            <SpeedChart accounts={accounts} colors={accountColors} windowKey={windowKey} />
          </Card>
          <Card padding="none" title="Accounts" subtitle="Last probe, 24H and 7D values per account">
            <AccountTable accounts={accounts} />
          </Card>
          <Card padding="none" title="Recent probes" subtitle="Newest first, last 60 probes">
            <RecentTable recent={recent} />
            {recentAll.length > pageSize ? (
              <Pagination
                currentPage={page}
                pageSize={pageSize}
                totalItems={recentAll.length}
                onPageChange={setPage}
                onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
                className="border-t border-w-5 px-4"
              />
            ) : null}
          </Card>
          {host ? (
            <p className="font-mono text-[11px] text-faint">
              load {host.load1} / {host.load5} / {host.load15} on {host.cpus} cores - router cpu {host.router?.cpuPct ?? "-"}%
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
