"use client";

import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { Card, Button, Badge, StatTile, SegmentedControl, PageHeader, Skeleton } from "@/shared/components/ui";

const SavedTokensChart = dynamic(() => import("./SavedTokensChart"), { ssr: false, loading: () => <Skeleton className="h-[220px] w-full" /> });

const fmtTokens = (n) => {
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n || 0);
};

const fmtUptime = (ms) => {
  if (!ms || ms <= 0) return "-";
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h${String(m % 60).padStart(2, "0")}m` : `${m}m`;
};

const WINDOW_TABS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last7d", label: "7 days" },
  { id: "last30d", label: "30 days" },
  { id: "all", label: "All time" },
];

const REASON_LABELS = {
  applied: "Prompt exceeded threshold",
  below_threshold: "Below size threshold",
  not_profitable: "Compression not profitable",
  below_min_chars: "Below minimum chars",
  below_min_tokens: "Below minimum tokens",
  unsupported_model: "Model not in allowlist",
  unsupported_format: "Non-Claude request format",
  timeout: "Compression timed out",
  transform_error: "Transform error",
  passthrough: "Passthrough",
  disabled: "Disabled",
  not_installed: "Not installed",
};

export default function PxpipeClient() {
  const [status, setStatus] = useState(null);
  const [health, setHealth] = useState(null);
  const [stats, setStats] = useState(null);
  const [logs, setLogs] = useState(null);
  const [windowId, setWindowId] = useState("last7d");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, statsRes, logsRes] = await Promise.all([
        fetch("/api/pxpipe/status", { headers: { "Cache-Control": "no-store" } }),
        fetch("/api/pxpipe/stats"),
        fetch("/api/pxpipe/logs?limit=50"),
      ]);
      setStatus(await statusRes.json());
      setStats(await statsRes.json());
      setLogs(await logsRes.json());
      const healthRes = await fetch("/api/pxpipe/health", { method: "POST" });
      setHealth(await healthRes.json());
    } catch {
      /* sections render placeholders */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const w = stats?.windows?.[windowId];
  const statusLabel = !status
    ? "-"
    : !status.installed
      ? "Not installed"
      : health?.healthy
        ? "Healthy"
        : status.running
          ? "Running"
          : "Stopped";
  const statusVariant = health?.healthy ? "success" : status?.installed ? "warning" : "default";

  const initialLoading = loading && !status && !stats;

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
      <PageHeader
        title="Pxpipe"
        description="Prompt compression pipeline stats and logs"
        actions={
          <>
            <Button size="sm" variant="ghost" href="/dashboard/token-saver">
              Token Saver settings
            </Button>
            <Button size="sm" variant="secondary" icon="refresh" loading={loading} onClick={refresh}>
              Refresh
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-w-10 border border-w-10">
        <StatTile
          label="Status"
          value={initialLoading ? <Skeleton className="h-5 w-20" /> : <Badge variant={statusVariant} dot>{statusLabel}</Badge>}
          subtitle={status?.enabled ? "Enabled in pipeline" : "Disabled in pipeline"}
          className="border-0"
        />
        <StatTile label="Version" value={initialLoading ? <Skeleton className="h-7 w-16" /> : status?.version ? `v${status.version}` : "-"} subtitle="pxpipe-proxy" className="border-0" />
        <StatTile label="Uptime" value={initialLoading ? <Skeleton className="h-7 w-16" /> : fmtUptime(status?.uptimeMs)} subtitle="module loaded" className="border-0" />
        <StatTile label="Requests" value={initialLoading ? <Skeleton className="h-7 w-16" /> : w ? w.requests.toLocaleString() : "-"} className="border-0" />
        <StatTile label="Compressed" value={initialLoading ? <Skeleton className="h-7 w-16" /> : w ? w.compressed.toLocaleString() : "-"} className="border-0" />
        <StatTile label="Bypassed" value={initialLoading ? <Skeleton className="h-7 w-16" /> : w ? w.bypassed.toLocaleString() : "-"} className="border-0" />
      </div>

      <Card title="Token savings (estimated)" action={
        <SegmentedControl
          size="sm"
          options={WINDOW_TABS.map((t) => ({ value: t.id, label: t.label }))}
          value={windowId}
          onChange={setWindowId}
        />
      }>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Original tokens</p>
            <p className="font-mono text-[18px] text-foreground">{w ? fmtTokens(w.tokensBeforeEst) : "-"}</p>
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">After PXPIPE</p>
            <p className="font-mono text-[18px] text-foreground">{w ? fmtTokens(w.tokensAfterEst) : "-"}</p>
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Saved</p>
            <p className="font-mono text-[18px] text-highlight">{w ? fmtTokens(w.tokensSavedEst) : "-"}</p>
          </div>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Reduction</p>
            <p className="font-mono text-[18px] text-highlight">{w ? `${w.savedPct}%` : "-"}</p>
          </div>
        </div>
        <p className="text-[12px] text-muted mt-3">
          Estimates from body size before/after imaging; billed usage per request
          (recorded on the Usage page) remains the ground truth. Images generated:{" "}
          {w ? w.imagesGenerated.toLocaleString() : "-"} · avg compression time:{" "}
          {w ? `${w.avgCompressionMs}ms` : "-"} · errors: {w ? w.errors : "-"}
        </p>
      </Card>

      <Card title="Tokens saved - last 30 days">
        {initialLoading ? (
          <Skeleton className="h-[220px] w-full" />
        ) : stats?.timeline?.some((d) => d.tokensSavedEst > 0) ? (
          <SavedTokensChart data={stats.timeline} formatTokens={fmtTokens} />
        ) : (
          <div className="h-32 flex items-center justify-center text-muted text-[13px]">
            No savings recorded yet - enable PXPIPE in the Token Saver and route a large Claude-format request.
          </div>
        )}
      </Card>

      <Card title="History" padding="none">
        <div className="overflow-x-auto">
          <table className="ui-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Model</th>
                <th className="text-right">Original</th>
                <th className="text-right">Compressed</th>
                <th className="text-right">Saved</th>
                <th className="text-right">%</th>
                <th className="text-right">Duration</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {initialLoading ? (
                [0, 1, 2, 3, 4].map((i) => (
                  <tr key={i}>
                    <td colSpan={8} className="py-2"><Skeleton className="h-4 w-full" /></td>
                  </tr>
                ))
              ) : null}
              {(stats?.recent || []).slice(0, 50).map((ev, i) => (
                <tr key={`${ev.ts}-${i}`}>
                  <td className="whitespace-nowrap text-muted">
                    {new Date(ev.ts).toLocaleString()}
                  </td>
                  <td className="font-mono text-[12px]">{ev.provider ? `${ev.provider}/${ev.model}` : ev.model || "-"}</td>
                  <td className="text-right font-mono text-[12px]">
                    {ev.applied ? fmtTokens(ev.tokensBeforeEst) : "-"}
                  </td>
                  <td className="text-right font-mono text-[12px]">
                    {ev.applied ? fmtTokens(ev.tokensAfterEst) : "-"}
                  </td>
                  <td className="text-right font-mono text-[12px] text-highlight">
                    {ev.applied ? fmtTokens(ev.tokensSavedEst) : "-"}
                  </td>
                  <td className="text-right font-mono text-[12px]">
                    {ev.applied ? `${ev.savedPct}%` : "-"}
                  </td>
                  <td className="text-right font-mono text-[12px]">
                    {ev.durationMs != null ? `${ev.durationMs}ms` : "-"}
                  </td>
                  <td>
                    <Badge
                      variant={
                        ev.applied
                          ? "success"
                          : ev.reason === "transform_error" || ev.reason === "timeout"
                            ? "error"
                            : "warning"
                      }
                    >
                      {ev.applied ? "Compressed" : REASON_LABELS[ev.reason] || ev.reason}
                    </Badge>
                  </td>
                </tr>
              ))}
              {!initialLoading && (!stats?.recent || stats.recent.length === 0) && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-muted text-[13px]">
                    No PXPIPE activity yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="PXPIPE Logs" id="logs">
        {logs?.installLog ? (
          <pre className="bg-well border border-w-10 p-3 text-[12px] font-mono overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap text-label">
            {logs.installLog}
          </pre>
        ) : (
          <p className="text-[13px] text-muted">No install log yet.</p>
        )}
      </Card>
    </div>
  );
}
