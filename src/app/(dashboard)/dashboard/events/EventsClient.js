"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, EmptyState, PageHeader, Pagination, SegmentedControl, Select, Skeleton } from "@/shared/components/ui";
import { formatDateTime } from "@/shared/utils/format";
import EventList from "./EventList";
import NextResets from "./NextResets";
import { PROVIDER_LABEL } from "./eventHelpers";

const TYPE_OPTIONS = [
  { value: "", label: "All" },
  { value: "resets", label: "Resets" },
  { value: "tokens", label: "Reset tokens" },
  { value: "limits", label: "Limits" },
  { value: "models", label: "Free models" },
];
const PROVIDER_OPTIONS = [
  { value: "", label: "All providers" },
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
];
const DEFAULT_PAGE_SIZE = 20;

export default function EventsClient() {
  const [filters, setFilters] = useState({ type: "", provider: "", connectionId: "", page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ""));
    try {
      const res = await fetch(`/api/events?${query}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      setData(body.data);
      setLoading(false);
    } catch (err) {
      if (err.name === "AbortError") return;
      setError("Resets could not be loaded.");
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => load(controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  const change = (patch) => setFilters((prev) => ({ ...prev, page: 1, ...patch }));
  const accounts = data?.accounts || [];
  const accountOptions = [
    { value: "", label: "All accounts" },
    ...accounts
      .filter((account) => !filters.provider || account.provider === filters.provider)
      .map((account) => ({ value: account.connectionId, label: `${account.name} (${PROVIDER_LABEL[account.provider] || account.provider})` })),
  ];
  const items = data?.items || [];
  const filtered = Boolean(filters.type || filters.provider || filters.connectionId);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title="History" description="Limit resets, reset tokens and free model changes, newest first.">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div role="group" aria-label="Event type" className="min-w-0">
            <SegmentedControl options={TYPE_OPTIONS} value={filters.type} onChange={(type) => change({ type })} />
          </div>
          <Select
            aria-label="Provider"
            value={filters.provider}
            options={PROVIDER_OPTIONS}
            onChange={(e) => change({ provider: e.target.value, connectionId: "" })}
            className="sm:w-44"
          />
          <Select
            aria-label="Account"
            value={filters.connectionId}
            options={accountOptions}
            onChange={(e) => change({ connectionId: e.target.value })}
            className="sm:w-64"
          />
        </div>
      </PageHeader>

      <NextResets accounts={accounts} />

      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-w-10 px-4 py-3">
          <p className="text-[13px] text-danger">{error}</p>
          <Button variant="outline" size="sm" onClick={() => load()}>Retry</Button>
        </div>
      ) : loading ? (
        <div className="flex flex-col gap-3 border border-w-10 p-4" role="status" aria-busy="true">
          <span className="sr-only">Loading events</span>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="ml-auto h-3.5 w-16" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon="history"
          title={filtered ? "No matching events" : "No events yet"}
          description={data?.recordingSince
            ? `Events are recorded since ${formatDateTime(data.recordingSince)}. Earlier resets and tokens are not available.`
            : "Events appear as soon as a reset or reset token is seen."}
        />
      ) : (
        <>
          <EventList items={items} />
          <Pagination
            currentPage={data.pagination.page}
            pageSize={data.pagination.pageSize}
            totalItems={data.pagination.total}
            onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
            onPageSizeChange={(pageSize) => change({ pageSize })}
          />
        </>
      )}
    </div>
  );
}
