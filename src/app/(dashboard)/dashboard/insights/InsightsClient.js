"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, EmptyState, Select, Skeleton } from "@/shared/components/ui";
import dynamic from "next/dynamic";
import KpiRow from "./components/KpiRow";
const SavingsChart = dynamic(() => import("./components/SavingsChart"), { ssr: false });
const TokenFlowChart = dynamic(() => import("./components/TokenFlowChart"), { ssr: false });
import CacheBreakdown from "./components/CacheBreakdown";
import SaversPanel from "./components/SaversPanel";

const ALL = "__all__";

const PERIOD_MAP = {
  today: "24h",
  "24h": "24h",
  "7d": "7d",
  "30d": "30d",
  "60d": "60d",
  all: "60d",
};

function mapPeriod(period) {
  return PERIOD_MAP[period] || "7d";
}

function periodNote(period) {
  if (period === "all") return "Savings cover at most the last 60 days";
  if (period === "today") return "Savings use the last 24h";
  return "";
}

export default function SavingsView({ period = "7d" }) {
  const apiPeriod = mapPeriod(period);
  const note = periodNote(period);
  const [model, setModel] = useState(ALL);
  const [connectionId, setConnectionId] = useState(ALL);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ period: apiPeriod });
      if (model !== ALL) qs.set("model", model);
      if (connectionId !== ALL) qs.set("connectionId", connectionId);
      const res = await fetch(`/api/insights?${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to load insights");
      setData(json.data);
    } catch (e) {
      setError(e.message || "Failed to load insights");
    } finally {
      setLoading(false);
    }
  }, [apiPeriod, model, connectionId]);

  useEffect(() => { load(); }, [load]);

  const modelOptions = useMemo(() => {
    const list = (data?.byModel || []).map((m) => ({ value: m.key, label: m.key }));
    if (model !== ALL && !list.some((o) => o.value === model)) list.push({ value: model, label: model });
    return [{ value: ALL, label: "All models" }, ...list];
  }, [data, model]);

  const accountOptions = useMemo(() => {
    const list = (data?.accounts || []).map((a) => ({ value: a.id, label: `${a.name} (${a.provider})` }));
    return [{ value: ALL, label: "All accounts" }, ...list];
  }, [data]);

  return (
    <div className="flex min-w-0 flex-col gap-4 px-1 sm:gap-6 sm:px-0">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:w-[480px]">
          <Select aria-label="Filter by model" options={modelOptions} value={model} onChange={(e) => setModel(e.target.value)} placeholder="All models" />
          <Select aria-label="Filter by account" options={accountOptions} value={connectionId} onChange={(e) => setConnectionId(e.target.value)} placeholder="All accounts" />
        </div>
      </div>
      {note && <p className="text-[11px] text-muted">{note}</p>}

      {error && (
        <div className="flex items-center justify-between gap-3 border border-danger/30 bg-danger-soft p-3 text-[13px] text-danger" role="alert">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-mono text-[11px] uppercase tracking-[0.02em] text-w-90 underline-offset-2 hover:underline">Retry</button>
        </div>
      )}

      {!data && loading ? (
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6" role="status" aria-busy="true" aria-label="Loading insights">
          <div className="grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-3 w-20" />
              </div>
            ))}
          </div>
          <Skeleton className="h-[320px] w-full" />
          <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
            <Skeleton className="h-[300px] w-full" />
            <Skeleton className="h-[300px] w-full" />
          </div>
          <Skeleton className="h-[180px] w-full" />
        </div>
      ) : data ? (
        <div className={`flex min-w-0 flex-col gap-4 sm:gap-6 transition-opacity ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          <KpiRow data={data} />
          {data.totals.requests === 0 ? (
            <EmptyState
              icon="insights"
              title="No requests in this period"
              description="Savings appear as soon as traffic flows through the router. Try a longer period or clear the filters."
            />
          ) : (
            <>
              <SavingsChart series={data.series} bucket={data.bucket} />
              <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2 sm:gap-6">
                <TokenFlowChart series={data.series} bucket={data.bucket} />
                <CacheBreakdown byModel={data.byModel} byEndpoint={data.byEndpoint} />
              </div>
              <SaversPanel totals={data.totals} />
            </>
          )}
          <p className="text-[11px] text-muted">
            Values are list-price equivalents from the pricing table, not your actual bill. Subscription traffic is not charged per token.
            {data.totals.unpriced > 0 && ` ${fmtCount(data.totals.unpriced)} requests had no price and count as $0.`}
            {" "}Generated {new Date(data.generatedAt).toLocaleTimeString()} from {fmtCount(data.rowCount)} requests.
          </p>
        </div>
      ) : null}
    </div>
  );
}

const fmtCount = (n) => new Intl.NumberFormat("en-US").format(n || 0);
