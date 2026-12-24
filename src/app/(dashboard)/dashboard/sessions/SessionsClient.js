"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, Dropdown, Input, Modal, PageHeader, Pagination, SegmentedControl, Select, Skeleton, StatTile, Tooltip } from "@/shared/components/ui";
import { fmtPct, fmtRelative, fmtTokens, fmtUsd } from "../insights/format";
import { peekJson, primeJson } from "@/shared/services/clientFetchCache";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";
import SessionDetailDrawer from "./components/SessionDetailDrawer";
import KeepAlivePanel from "./components/KeepAlivePanel";
import { summarizeRewriteCauses } from "./components/rewriteCauses";
import { TONE_CLASS, fmtMs, fmtTps, verdict } from "./speed";

const REFRESH_MS = 5000;
const SEARCH_DEBOUNCE_MS = 250;
const DEFAULT_VIEW_URL = "/api/sessions?sort=lastSeen&page=1&pageSize=25";
const LARGE_CONTEXT = 400000;
const ALL = "__all__";
const BROADCAST = "*";
const MAX_MESSAGE = 4000;
const PAGE_SIZES = [10, 25, 50];
const LIVE_SLOTS_MIN = 8;
const ACCOUNT_POPOVER_VIEWPORT_MARGIN = 8;

const STATUS_FILTERS = [
  { value: "active", label: "Active" },
  { value: "running", label: "Running" },
  { value: "all", label: "Last 7 days" },
];

const STATUS_BADGE = {
  running: { label: "Running", variant: "success" },
  idle: { label: "Idle", variant: "default" },
  inactive: { label: "Inactive", variant: "default" },
};

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

export default function SessionsClient() {
  const [data, setData] = useState(() => peekJson(DEFAULT_VIEW_URL)?.data ?? null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!data);
  const [statusFilter, setStatusFilter] = useState("active");
  const [keyFilter, setKeyFilter] = useState(ALL);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("lastSeen");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[1]);
  const [compose, setCompose] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const latestRequest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(query.trim()); setPage(1); }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  const url = useMemo(() => {
    const params = new URLSearchParams();
    if (statusFilter === "all") params.set("inactive", "1");
    if (statusFilter === "running") params.set("running", "1");
    if (keyFilter !== ALL) params.set("key", keyFilter);
    if (search) params.set("q", search);
    params.set("sort", sort);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    return `/api/sessions?${params}`;
  }, [statusFilter, keyFilter, search, sort, page, pageSize]);

  const load = useCallback(async () => {
    const id = ++latestRequest.current;
    try {
      const res = await fetch(url);
      const json = await res.json().catch(() => null);
      if (id !== latestRequest.current) return;
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to load sessions");
      primeJson(url, json);
      setData(json.data);
      setError("");
    } catch (e) {
      if (id === latestRequest.current) setError(e.message || "Failed to load sessions");
    } finally {
      if (id === latestRequest.current) setLoading(false);
    }
  }, [url]);

  useEffect(() => { load(); }, [load]);
  useVisiblePolling(load, REFRESH_MS);

  const changeFilter = (setter) => (value) => { setter(value); setPage(1); };

  const sessions = data?.sessions || [];
  const totalItems = data?.pagination?.total ?? 0;
  const activeCount = data?.totals?.active ?? 0;
  const running = data?.totals?.running ?? 0;
  const large = data?.totals?.largeContext ?? 0;
  const keyOptions = [{ value: ALL, label: "All keys" }, ...(data?.keys || []).map((k) => ({ value: k.id, label: k.name }))];
  const openInstructions = (data?.instructions || []).filter((i) => !i.cancelledAt && (!i.expiresAt || i.expiresAt > Date.now()));

  const header = (
    <PageHeader
      title="Sessions"
      description="Live per-conversation metrics: context size, speed, cost and operator messages"
      count={data ? activeCount : undefined}
      actions={
        <Button icon="campaign" onClick={() => setCompose({ target: BROADCAST })}>
          Message all
        </Button>
      }
    />
  );

  if (loading && !data) {
    return (
      <div className="flex min-w-0 flex-col gap-6 px-1 sm:px-0">
        {header}
        <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-16" />
              <Skeleton className="h-3 w-32" />
            </div>
          ))}
        </div>
        <div className="border border-w-10 bg-surface">
          <div className="flex h-9 items-center gap-6 border-b border-w-10 bg-w-5 px-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-3 w-16" />
            ))}
          </div>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex h-12 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-40" />
              <Skeleton className="ml-auto h-3 w-20" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 px-1 sm:gap-6 sm:px-0">
      {header}
      <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Active sessions" value={activeCount} subtitle="Not inactive" className="min-w-0" />
        <StatTile label="Running now" value={running} subtitle={`${Math.max(activeCount - running, 0)} idle`} active={running > 0} className="min-w-0">
          <LiveSlots running={running} />
        </StatTile>
        <StatTile label="Context over 400K" value={large} subtitle="Large context sessions" className="min-w-0" />
        <StatTile label="Open messages" value={openInstructions.length} subtitle="Pending instructions" className="min-w-0" />
      </div>

      <Link
        href="/dashboard/live"
        className="inline-flex items-center gap-1 self-start text-xs font-medium text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-w-90"
      >
        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">monitoring</span>
        Router speed and health in Live
      </Link>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedControl options={STATUS_FILTERS} value={statusFilter} onChange={changeFilter(setStatusFilter)} className="w-full sm:w-auto" />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] lg:w-[720px]">
          <Input aria-label="Search sessions" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search key, model, client" inputClassName="text-xs" />
          <Select aria-label="Filter by key" options={keyOptions} value={keyFilter} onChange={(e) => changeFilter(setKeyFilter)(e.target.value)} />
          <Select
            aria-label="Sort sessions"
            value={sort}
            onChange={(e) => changeFilter(setSort)(e.target.value)}
            options={[
              { value: "lastSeen", label: "Sort: last activity" },
              { value: "context", label: "Sort: context size" },
              { value: "cost", label: "Sort: cost" },
              { value: "rewrites", label: "Sort: cache rewrites" },
              { value: "requests", label: "Sort: requests" },
              { value: "ttft", label: "Sort: slowest first token" },
            ]}
          />
        </div>
      </div>

      <KeepAlivePanel keys={data?.keys} />

      {error && (
        <Card className="flex items-center justify-between gap-3 border-danger/30 bg-danger-soft p-3 text-sm" role="alert">
          <span className="text-danger">{error}</span>
          <button type="button" onClick={load} className="text-xs font-medium text-muted hover:text-w-90">Retry</button>
        </Card>
      )}

      {loading && !data ? null : (
        <Card className="min-w-0 overflow-hidden p-0">
          {totalItems === 0 ? (
            <EmptyState filtered={(data?.totals?.sessions ?? 0) > 0} />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="ui-table min-w-[1080px]">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>Key / client</th>
                      <th>Model</th>
                      <th className="text-right">Context</th>
                      <th className="text-right">Requests</th>
                      <th className="text-right">Cache</th>
                      <th className="text-right">Speed</th>
                      <th className="text-right">Cost</th>
                      <th>Last activity</th>
                      <th><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s) => (
                      <SessionRow key={s.id} s={s} instructions={data?.instructions || []} onMessage={() => setCompose({ target: s.id, session: s })} onOpen={() => setDetailId(s.id)} />
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                currentPage={data?.pagination?.page ?? page}
                pageSize={pageSize}
                totalItems={totalItems}
                onPageChange={setPage}
                onPageSizeChange={changeFilter(setPageSize)}
                className="border-t border-w-5 px-3 "
              />
            </>
          )}
        </Card>
      )}

      <InstructionsPanel instructions={data?.instructions || []} onChanged={load} />

      <p className="text-[11px] text-muted">
        A session is one conversation of one client. Only metrics are stored, never message content. Cost is the list-price equivalent, not your bill.
        {data?.generatedAt && ` Updated ${new Date(data.generatedAt).toLocaleTimeString()}.`}
      </p>

      <ComposeModal compose={compose} onClose={() => setCompose(null)} onSent={() => { setCompose(null); load(); }} />
      <SessionDetailDrawer sessionId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}

function LiveSlots({ running }) {
  const filled = Math.max(running || 0, 0);
  const count = Math.max(filled, LIVE_SLOTS_MIN);
  return (
    <div className="mt-2 flex flex-wrap items-end gap-0.5" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={`h-[30px] w-[14px] border ${i < filled ? "border-highlight bg-highlight" : "border-w-24"}`}
        />
      ))}
    </div>
  );
}

function SessionRow({ s, instructions, onMessage, onOpen }) {
  const st = STATUS_BADGE[s.status] || STATUS_BADGE.idle;
  const pending = instructions.filter((i) => i.target === s.id && !i.cancelledAt && !i.deliveredTo?.[s.id]).length;
  const delivered = instructions.filter((i) => i.deliveredTo?.[s.id] != null).length;
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (event) => {
      if (event.target.closest && event.target.closest(`[data-session-menu="${s.id}"]`)) return;
      setMenuOpen(false);
    };
    const onKey = (event) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, s.id]);
  const messagesWaiting = pending > 0 ? `${pending} message${pending === 1 ? "" : "s"} waiting` : delivered > 0 ? `${delivered} message${delivered === 1 ? "" : "s"} sent` : null;
  const rewriteSummary = summarizeRewriteCauses(s.rewriteCauses);

  return (
    <tr className="border-t border-w-5 align-top ">
      <td className="px-3 py-2.5">
        <Badge size="sm" variant={st.variant} dot={s.status === "running"}>{st.label}</Badge>
      </td>
      <td className="px-3 py-2.5">
        <div className="flex min-w-0 flex-col">
          <button type="button" onClick={onOpen} className="truncate text-left text-xs font-medium text-w-90 hover:text-foreground hover:underline" title="Show timings of this session">{s.apiKeyName || "No key"}</button>
          <span className="text-[11px] text-muted">{s.clientTool || "api"} · {s.messages} messages</span>
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="flex flex-col">
          <ModelAccounts session={s} />
          <span className="text-[11px] text-muted">effort {s.effort || "default"}</span>
        </div>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        <span className={s.contextTokens >= LARGE_CONTEXT ? "font-medium text-warning" : "text-w-90"} title={s.contextTokens >= LARGE_CONTEXT ? "Large context: every step re-reads it. A new chat is faster." : undefined}>
          {fmtTokens(s.contextTokens)}
        </span>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        <div className="flex flex-col items-end">
          <span className="text-w-90">{s.requests}</span>
          {s.errors > 0 && <span className="text-[11px] text-danger">{s.errors} failed</span>}
        </div>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        <div className="flex flex-col items-end">
          <span className="text-w-90">{s.cacheHitRate == null ? "-" : fmtPct(s.cacheHitRate)}</span>
          {s.rewrites > 0 && (
            <Tooltip text={`Rewrites: cache writes above 30k tokens or 30% of the prompt. The prompt cache is rebuilt on every such step.${rewriteSummary ? ` Causes: ${rewriteSummary}.` : ""}`}>
              <span tabIndex={0} className="inline-flex items-center gap-1 text-[11px] text-warning underline decoration-dotted underline-offset-2">
                {s.rewrites} rewrite{s.rewrites === 1 ? "" : "s"}
              </span>
            </Tooltip>
          )}
        </div>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        <SpeedCell s={s} onOpen={onOpen} />
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums text-w-90">{s.cost == null ? "-" : fmtUsd(s.cost)}</td>
      <td className="px-3 py-2.5">
        <div className="flex flex-col">
          <span className="text-xs text-w-90" title={new Date(s.lastSeenAt).toLocaleString()}>{fmtRelative(iso(s.lastSeenAt))}</span>
          <span className="text-[11px] text-muted">started {fmtRelative(iso(s.startedAt))}</span>
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center justify-end gap-1.5">
          {messagesWaiting ? (
            <span className="hidden whitespace-nowrap text-[11px] text-muted sm:inline" title="Messages waiting or sent to this session">{messagesWaiting}</span>
          ) : null}
          <span className="relative inline-flex" data-session-menu={s.id}>
            <Button
              size="icon"
              variant="ghost"
              icon="more_horiz"
              aria-label={`Actions for session of ${s.apiKeyName || "unknown key"}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
            />
            <Dropdown open={menuOpen} align="right">
              <Dropdown.Item onClick={() => { setMenuOpen(false); onMessage(); }}>
                <span aria-hidden="true" className="material-symbols-outlined text-[14px] text-icon">chat</span>
                Send message
              </Dropdown.Item>
              <Dropdown.Item onClick={() => { setMenuOpen(false); onOpen(); }}>
                <span aria-hidden="true" className="material-symbols-outlined text-[14px] text-icon">speed</span>
                Show timings
              </Dropdown.Item>
            </Dropdown>
          </span>
        </div>
      </td>
    </tr>
  );
}

function ModelAccounts({ session }) {
  const anchorRef = useRef(null);
  const popoverRef = useRef(null);
  const [position, setPosition] = useState(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const id = `session-accounts-${session.id}`;
  const accounts = session.accounts || [];
  const open = (hovered || focused) && !dismissed;

  const positionPopover = useCallback(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    const popover = popoverRef.current;
    if (!rect || !popover) return;
    const margin = ACCOUNT_POPOVER_VIEWPORT_MARGIN;
    const { offsetWidth: width, offsetHeight: height } = popover;
    const bottomSpace = window.innerHeight - rect.bottom - margin;
    const topSpace = rect.top - margin;
    const upward = height > bottomSpace && topSpace > bottomSpace;
    setPosition({
      left: Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)),
      top: Math.max(margin, Math.min(upward ? rect.top - height : rect.bottom, window.innerHeight - height - margin)),
      upward,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    positionPopover();
    window.addEventListener("scroll", positionPopover, { capture: true, passive: true });
    window.addEventListener("resize", positionPopover);
    return () => {
      window.removeEventListener("scroll", positionPopover, true);
      window.removeEventListener("resize", positionPopover);
    };
  }, [open, accounts.length, positionPopover]);

  return (
    <div
      className="group relative inline-flex max-w-full self-start"
      onMouseEnter={() => { setHovered(true); setDismissed(false); positionPopover(); }}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => { setFocused(true); setDismissed(false); positionPopover(); }}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => { if (event.key === "Escape") setDismissed(true); }}
    >
      <span ref={anchorRef} tabIndex={0} aria-describedby={id} className="font-mono text-[11px] text-w-90 underline decoration-dotted decoration-w-24 underline-offset-2">
        {session.model || "-"}
      </span>
      <div
        ref={popoverRef}
        id={id}
        role="tooltip"
        className={`fixed z-30 w-60 min-w-[240px] pointer-events-none opacity-0 transition-[opacity] duration-150 ease-terminal ${dismissed ? "" : "group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"} ${position?.upward ? "pb-1" : "pt-1"}`}
        style={position ? { left: position.left, top: position.top } : { visibility: "hidden" }}
      >
        <div className="max-h-[calc(100dvh-1.25rem)] overflow-y-auto border border-w-16 bg-surface-2 p-2 shadow-popup">
          <div className="mb-1 flex items-center gap-2 font-mono text-[11px] uppercase text-label">
            <span className="shrink-0 font-normal" aria-hidden="true"><span className="tracking-[-2px] opacity-35">/</span>/</span>Accounts
          </div>
          {accounts.length ? accounts.map((account) => (
            <div key={account.id} className="flex items-center gap-2 border-t border-w-5 py-1.5">
              <span className={`size-1.5 shrink-0 ${account.current ? "bg-highlight" : "bg-w-20"}`} aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs text-w-90" title={account.name}>{account.name}</span>
                <span className="truncate text-[11px] text-muted">{account.provider}</span>
              </div>
              <span className="shrink-0 text-right font-mono text-[11px] text-w-70" title={account.current ? "Current account requests" : "Account requests"}>{account.requests}</span>
            </div>
          )) : <p className="text-[11px] text-muted">No account recorded yet</p>}
        </div>
      </div>
    </div>
  );
}

function SpeedCell({ s, onOpen }) {
  const v = verdict(s.lastTiming);
  if (!s.speed?.count) return <span className="text-muted">-</span>;
  const tps = fmtTps(s.speed.tpsP50).replace(" tok/s", "");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full flex-col items-end whitespace-nowrap hover:underline"
      title={`Router p50 ${fmtMs(s.speed.routerP50)} · First token p50 ${fmtMs(s.speed.ttftP50)} · Output p50 ${fmtTps(s.speed.tpsP50)}. Click for details.`}
    >
      <span className="text-w-90">
        {tps}
        <span className="text-[11px] font-normal text-muted"> tok/s</span>
      </span>
      <span className="text-[11px] text-muted">TTFT {fmtMs(s.speed.ttftP50)}</span>
      {v && v.tone !== "success" && <span className={`text-[11px] ${TONE_CLASS[v.tone]}`}>{v.label}</span>}
    </button>
  );
}

function EmptyState({ filtered }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <span className="material-symbols-outlined text-[32px] text-icon" aria-hidden="true">forum</span>
      <span className="text-sm font-medium text-w-90">{filtered ? "No session matches the filters" : "No sessions yet"}</span>
      <span className="max-w-md text-xs text-muted">
        {filtered
          ? "Clear the search or pick another key or status."
          : "Sessions appear as soon as a client sends a request through the router. Each chat or CLI conversation is one session."}
      </span>
    </div>
  );
}

function deliveryText(ins) {
  const count = Object.keys(ins.deliveredTo || {}).length;
  if (ins.target === BROADCAST) return `${count} session${count === 1 ? "" : "s"} reached`;
  return count ? "Delivered" : "Waiting for next request";
}

function InstructionsPanel({ instructions, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState("");
  const recent = instructions.slice(0, 10);

  const cancel = async (id) => {
    setBusy(id);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/instructions?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Could not cancel");
      onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <span className="text-sm font-semibold uppercase tracking-wide text-muted">Recent messages</span>
      {err && <span className="text-xs text-danger" role="alert">{err}</span>}
      {!recent.length ? (
        <div className="flex flex-col items-center gap-1 py-6 text-center text-xs text-muted">
          <span className="material-symbols-outlined text-[22px] text-icon" aria-hidden="true">campaign</span>
          No messages sent yet. Use Message on a session, or Message all before a restart.
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {recent.map((i) => {
            const open = !i.cancelledAt && (!i.expiresAt || i.expiresAt > Date.now());
            return (
              <li key={i.id} className="flex min-w-0 flex-col gap-1 bg-w-5 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-xs text-w-90" title={i.text}>{i.text}</span>
                  <span className="text-[11px] text-muted">
                    {i.target === BROADCAST ? "All active sessions" : i.targetLabel || "Session"} · {fmtRelative(iso(i.createdAt))} · {deliveryText(i)}
                    {i.cancelledAt ? " · cancelled" : i.expiresAt && i.expiresAt <= Date.now() ? " · expired" : ""}
                  </span>
                </div>
                {open && (
                  <Button size="sm" variant="ghost" onClick={() => cancel(i.id)} loading={busy === i.id} className="self-start sm:self-auto">Stop</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-[11px] text-muted">
        Stop prevents further deliveries. A session that already got a message keeps it in its history: removing it would break that chat's cache.
      </p>
    </Card>
  );
}

const TEMPLATES = [
  { label: "Restart notice", text: "The router restarts in about 2 minutes. Finish the current step, save your work and summarize where you stopped, so the user can continue right after." },
  { label: "Start a new chat", text: "This conversation has a very large context, which makes every step slow. When the current task is done, tell the user to continue in a new chat and give a short handover summary for it." },
];

function ComposeModal({ compose, onClose, onSent }) {
  const [text, setText] = useState("");
  const [expires, setExpires] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (compose) {
      setText("");
      setExpires(compose.target === BROADCAST ? "30" : "");
      setErr("");
    }
  }, [compose]);

  if (!compose) return null;
  const broadcast = compose.target === BROADCAST;
  const tooLong = text.length > MAX_MESSAGE;

  const send = async () => {
    if (!text.trim()) { setErr("Write a message first."); return; }
    if (tooLong) { setErr(`Keep it under ${MAX_MESSAGE} characters.`); return; }
    const minutes = expires.trim() ? Number(expires) : null;
    if (minutes != null && (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440)) {
      setErr("Expiry must be between 1 and 1440 minutes.");
      return;
    }
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/sessions/instructions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: compose.target, text, expiresInMinutes: minutes }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Could not send");
      onSent();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={broadcast ? "Message all active sessions" : `Message · ${compose.session?.apiKeyName || "session"}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={sending}>Cancel</Button>
          <Button onClick={send} loading={sending} disabled={tooLong}>Send</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted">
          The model reads this with the next request of {broadcast ? "every session that is active now" : "this session"}, as an operator note after the newest message. It stays in that chat's history, so it costs a few tokens on every later step.
        </p>
        <div className="flex flex-wrap gap-2">
          {TEMPLATES.map((t) => (
            <button key={t.label} type="button" onClick={() => setText(t.text)} className="border border-w-10 bg-surface-2 px-2 py-1 text-[11px] text-w-90 hover:bg-w-5">
              {t.label}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-medium text-muted">Message</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            autoFocus
            aria-invalid={!!err || tooLong}
            className="w-full border border-w-10 bg-well p-2 text-xs focus:outline-none focus:border-w-24"
            placeholder="e.g. Please wrap up and start a new chat for the next task."
          />
          <span className={`text-right text-[11px] ${tooLong ? "text-danger" : "text-muted"}`}>{text.length} / {MAX_MESSAGE}</span>
        </label>
        <Input
          label="Expires after (minutes, optional)"
          value={expires}
          onChange={(e) => setExpires(e.target.value.replace(/[^0-9]/g, ""))}
          placeholder={broadcast ? "30" : "never"}
          inputClassName="text-xs"
          hint="Sessions that have not sent a request by then do not get it."
        />
        {err && <span className="text-xs text-danger" role="alert">{err}</span>}
      </div>
    </Modal>
  );
}
