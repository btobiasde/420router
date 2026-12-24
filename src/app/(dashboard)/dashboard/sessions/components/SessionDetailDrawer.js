"use client";

import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import Drawer from "@/shared/components/Drawer";
import { Button, EmptyState, Skeleton } from "@/shared/components/ui";
import { formatDateTime } from "@/shared/utils/format";
import { useNotificationStore } from "@/store/notificationStore";
import { fmtRelative, fmtTokens } from "../../insights/format";
import { PHASES, TONE_CLASS, fmtMs, fmtTps, verdict } from "../speed";
import { rewriteCauseText } from "./rewriteCauses";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";

const REFRESH_MS = 5000;

function PhaseBar({ t }) {
  const parts = PHASES.map((p) => ({ ...p, ms: Math.max(0, t[p.key] || 0) }));
  const total = parts.reduce((a, p) => a + p.ms, 0);
  if (!total) return <div className="h-2 bg-w-5" />;
  return (
    <div className="flex h-2 w-full overflow-hidden bg-w-5" role="img" aria-label={parts.map((p) => `${p.label} ${fmtMs(p.ms)}`).join(", ")}>
      {parts.filter((p) => p.ms > 0).map((p) => (
        <span key={p.key} className={p.color} style={{ width: `${(p.ms / total) * 100}%` }} title={`${p.label}: ${fmtMs(p.ms)}`} />
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {PHASES.map((p) => (
        <span key={p.key} className="flex items-center gap-1 text-[11px] text-muted" title={p.hint}>
          <span className={`size-2 ${p.color}`} aria-hidden="true" />
          {p.label}
        </span>
      ))}
    </div>
  );
}

function SummaryCell({ label, value }) {
  return (
    <div className="flex flex-col gap-0.5 bg-w-5 px-3 py-2">
      <span className="ui-kicker">{label}</span>
      <span className="font-mono text-[13px] tabular-nums text-w-90">{value}</span>
    </div>
  );
}

export default function SessionDetailDrawer({ sessionId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to load session");
      setData(json.data);
      setError("");
    } catch (e) {
      setError(e.message || "Failed to load session");
    }
  }, [sessionId]);

  useEffect(() => {
    setData(null);
    setError("");
    if (sessionId) load();
  }, [sessionId, load]);
  useVisiblePolling(load, REFRESH_MS, !!sessionId);

  const notifyError = useNotificationStore((s) => s.error);
  const [keepAliveBusy, setKeepAliveBusy] = useState(null);

  const keepAliveAction = async (tag, body) => {
    setKeepAliveBusy(tag);
    try {
      const res = await fetch("/api/keepalive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, key: sessionId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error("request failed");
      await load();
    } catch {
      notifyError("Something went wrong. Please try again.");
    } finally {
      setKeepAliveBusy(null);
    }
  };

  const last = data?.timings?.[0];
  const v = verdict(last);
  const speed = data?.speed || {};

  return (
    <Drawer isOpen={!!sessionId} onClose={onClose} title={data ? `${data.apiKeyName || "No key"} · ${data.clientTool || "api"}` : "Session"} width="xl">
      {error && <p className="text-xs text-danger" role="alert">{error}</p>}
      {!data && !error ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading session">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="h-14 w-full" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
          <Skeleton className="h-40 w-full" />
        </div>
      ) : data ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <span className="font-mono text-xs text-w-90">{data.model || "-"} · effort {data.effort || "default"}</span>
            <span className="text-[11px] text-muted">{fmtTokens(data.contextTokens)} context · {data.requests} requests · last {fmtRelative(new Date(data.lastSeenAt).toISOString())}</span>
          </div>

          {v && (
            <div className="flex flex-col gap-1 bg-w-5 px-3 py-2.5">
              <span className={`text-xs font-semibold ${TONE_CLASS[v.tone]}`}>Last request: {v.label}</span>
              <span className="text-xs text-muted">{v.text}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <SummaryCell label="Router p50 / p90" value={`${fmtMs(speed.routerP50)} / ${fmtMs(speed.routerP90)}`} />
            <SummaryCell label="First token p50 / p90" value={`${fmtMs(speed.ttftP50)} / ${fmtMs(speed.ttftP90)}`} />
            <SummaryCell label="Output speed" value={fmtTps(speed.tpsP50)} />
            <SummaryCell label="Waited on limits" value={`${fmtMs(speed.waitTotal)}${speed.retried ? ` · ${speed.retried} retried` : ""}`} />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="ui-kicker">Recent requests</span>
              <Legend />
            </div>
            {!data.timings?.length ? (
              <EmptyState icon="speed" title="No timed requests" description="No timed requests yet. Timings appear with the next request of this session." />
            ) : (
              <div className="overflow-x-auto">
                <table className="ui-table min-w-[640px]">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Where the time went</th>
                      <th className="text-right">Router</th>
                      <th className="text-right">First token</th>
                      <th className="text-right">Speed</th>
                      <th className="text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.timings.map((t, i) => {
                      const tv = verdict(t);
                      return (
                        <tr key={`${t.at}-${i}`}>
                          <td className="whitespace-nowrap font-mono text-[11px] text-w-70" title={new Date(t.at).toLocaleString()}>
                            <div className="flex flex-col">
                              <span>{new Date(t.at).toLocaleTimeString()}</span>
                              <span className={`text-[10px] ${TONE_CLASS[tv?.tone] || "text-muted"}`}>{tv?.label}</span>
                            </div>
                          </td>
                          <td className="w-[40%]">
                            <PhaseBar t={t} />
                            <span className="mt-1 block text-[10px] text-muted">
                              {fmtTokens(t.contextTokens)} in · {fmtTokens(t.outTokens)} out{t.attempts > 1 ? ` · ${t.attempts} accounts tried` : ""}{(t.waitMs || 0) > 0 ? ` · waited ${fmtMs(t.waitMs)}` : ""}
                            </span>
                          </td>
                          <td className="text-right font-mono text-[12px] tabular-nums">{fmtMs(t.routerMs)}</td>
                          <td className="text-right font-mono text-[12px] tabular-nums">{fmtMs(t.ttftMs)}</td>
                          <td className="text-right font-mono text-[12px] tabular-nums">{fmtTps(t.tps)}</td>
                          <td className="text-right font-mono text-[12px] tabular-nums">{fmtMs(t.totalMs)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="text-[11px] text-muted">
            Router is time the router adds (checks, translation, prompts). Wait is time spent on account limits or fallbacks. First token is Anthropic reading the context; long values mostly mean a large context or a cache miss. Upload shows when the server stamps request start.
          </p>

          {!!data.rewriteLog?.length && (
            <div className="flex flex-col gap-2">
              <span className="ui-kicker">Cache rewrites</span>
              <div className="flex flex-col gap-1.5">
                {[...data.rewriteLog].reverse().map((r, i) => (
                  <div key={`${r.at}-${i}`} className="flex flex-col gap-0.5 bg-w-5 px-3 py-2">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="whitespace-nowrap font-mono text-[11px] text-w-70" title={new Date(r.at).toLocaleString()}>{new Date(r.at).toLocaleTimeString()}</span>
                      <span className="break-all font-mono text-xs text-w-90">{r.model || "-"}</span>
                      <span className="text-[11px] text-muted">{fmtTokens(r.writeTokens)} written · {fmtTokens(r.readTokens)} read</span>
                      <span className="text-xs text-w-70">{rewriteCauseText(r.cause)}</span>
                    </div>
                    {(r.where || typeof r.idleMs === "number") && (
                      <span className="break-words text-[11px] text-muted">
                        {[
                          r.where ? `at ${r.where}${typeof r.sizeBefore === "number" && typeof r.sizeNow === "number" ? ` (${r.sizeBefore} -> ${r.sizeNow} chars)` : ""}` : null,
                          typeof r.idleMs === "number" ? `${Math.round(r.idleMs / 60000)} min since the previous request` : null,
                        ].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.keepAlive && (
            <div className="flex flex-col gap-2">
              <span className="ui-kicker">Cache keep-alive</span>
              <div className="flex flex-col gap-0.5 bg-w-5 px-3 py-2">
                <span className="text-xs text-w-90">{`${data.keepAlive.pings ?? 0} pings, last ${data.keepAlive.lastResult || "-"}`}</span>
                <span className="text-[11px] text-muted" title={data.keepAlive.warmUntil ? formatDateTime(data.keepAlive.warmUntil) : undefined}>
                  {`Cache warm until ${data.keepAlive.warmUntil ? formatDateTime(data.keepAlive.warmUntil) : "-"}`}
                </span>
                {data.keepAlive.keepWarmUntil ? (
                  <span className="text-[11px] text-muted">{`Kept warm until ${formatDateTime(data.keepAlive.keepWarmUntil)}`}</span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="xs" variant="secondary" onClick={() => keepAliveAction("ping", { action: "ping" })} loading={keepAliveBusy === "ping"} disabled={!!keepAliveBusy}>Ping now</Button>
                <Button size="xs" variant="secondary" onClick={() => keepAliveAction("warm", { action: "keepWarm", hours: 4 })} loading={keepAliveBusy === "warm"} disabled={!!keepAliveBusy}>Keep warm 4 h</Button>
                <Button size="xs" variant="secondary" onClick={() => keepAliveAction("stop", { action: "stop", stopped: !data.keepAlive.stopped })} loading={keepAliveBusy === "stop"} disabled={!!keepAliveBusy}>
                  {data.keepAlive.stopped ? "Allow pings" : "Stop pings"}
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}

SessionDetailDrawer.propTypes = { sessionId: PropTypes.string, onClose: PropTypes.func.isRequired };
PhaseBar.propTypes = { t: PropTypes.object.isRequired };
SummaryCell.propTypes = { label: PropTypes.string, value: PropTypes.node };
