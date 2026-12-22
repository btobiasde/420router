"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, EmptyState, PageHeader, Skeleton } from "@/shared/components/ui";
import { useNotificationStore } from "@/store/notificationStore";
import { formatDateTime } from "@/shared/utils/format";
import MainModels from "./MainModels";
import ReleaseList from "./ReleaseList";
import AllModels from "./AllModels";

export default function ModelsClient() {
  const [data, setData] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const requestRef = useRef(0);
  const notify = useNotificationStore();

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/models/overview${showAll ? "?all=1" : ""}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error("overview");
      if (request !== requestRef.current) return;
      setData(body.data);
      setError(false);
    } catch {
      if (request === requestRef.current) setError(true);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [showAll]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const savePinned = async (ids) => {
    setSaving(true);
    try {
      const response = await fetch("/api/models/pinned", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) throw new Error(body.message || "Could not save pinned models");
      await load();
    } catch (err) {
      notify.error(err.message || "Could not save pinned models");
    } finally {
      setSaving(false);
    }
  };

  const togglePin = (entry) => {
    const shown = data.main.map((item) => item.id);
    if (entry.pinned) return savePinned(shown.filter((id) => id !== entry.id));
    return savePinned([...new Set([...shown, entry.id])]);
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/models/catalog-sync", { method: "POST" });
      if (!response.ok) throw new Error("sync");
      await load();
      notify.success("Catalog refreshed");
    } catch {
      notify.error("Could not refresh the catalog");
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
      <PageHeader
        title="Models"
        description="Copy model ids and see which new releases the router can use."
        actions={
          <>
            {data ? (
              <span className="text-[12px] text-muted">
                {data.catalogSyncedAt ? `Catalog updated ${formatDateTime(data.catalogSyncedAt)}` : "No release data yet"}
              </span>
            ) : null}
            <Button size="sm" variant="secondary" icon="refresh" onClick={refresh} loading={refreshing}>Refresh</Button>
          </>
        }
      />

      {error ? (
        <div className="flex items-center justify-between gap-3 border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
          <span>Could not load models.</span>
          <Button size="sm" variant="ghost" onClick={load}>Retry</Button>
        </div>
      ) : null}

      {data ? (
        <>
          <MainModels entries={data.main} source={data.mainSource} onTogglePin={togglePin} onReset={() => savePinned([])} saving={saving} />
          <ReleaseList releases={data.releases} />
          <AllModels models={data.models} showAll={showAll} onShowAll={setShowAll} loading={loading} onTogglePin={togglePin} saving={saving} />
        </>
      ) : loading ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true">
          <span className="sr-only">Loading models</span>
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <EmptyState icon="deployed_code" title="Models unavailable" description="The model list could not be loaded." actionLabel="Retry" onAction={load} />
      )}
    </div>
  );
}
