"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, EmptyState, Input, PageHeader, SegmentedControl, Skeleton, Toggle, Tooltip } from "@/shared/components/ui";
import { useNotificationStore } from "@/store/notificationStore";
import { formatAgo, formatDateTime, formatMs } from "@/shared/utils/format";
import CopyId from "../components/CopyId";
import { formatContext } from "../components/modelFormat";
import AddToComboModal from "./AddToComboModal";
import FreeLimit from "./FreeLimit";
import useFreeLimits from "./useFreeLimits";
import { freeSinceText, isNewlyFree } from "./freeFormat";

const URL = "/api/models/free";

async function request(options) {
  const res = await fetch(URL, { cache: "no-store", ...options });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) throw new Error(body?.message || "Something went wrong");
  return body.data;
}

const post = (payload) => request({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });

function TestResult({ test }) {
  if (!test) return <span className="text-[12px] text-faint">Not tested</span>;
  const text = `Tested ${formatDateTime(test.at)}${test.status && !test.ok ? `, HTTP ${test.status}` : ""}`;
  const limited = !test.ok && test.status === 429;
  return (
    <Tooltip text={text}>
      <Badge variant={test.ok ? "highlight" : limited ? "warning" : "danger"} dot>{test.ok ? `Works, ${formatMs(test.latencyMs)}` : limited ? "Limit reached" : "No answer"}</Badge>
    </Tooltip>
  );
}

function Features({ model }) {
  const list = [model.reasoning && "Thinking", model.tools && "Tools", model.vision && "Images"].filter(Boolean);
  return <span className="text-[12px] text-w-70">{list.length ? list.join(", ") : "Text only"}</span>;
}

function UsedIn({ names }) {
  if (!names.length) return null;
  return <span className="text-[12px] text-muted">Used in <Link href="/dashboard/combos" className="text-w-90 hover:text-foreground hover:underline">{names.join(", ")}</Link></span>;
}

function ModelRow({ model, limits, testing, onTest, onAdd }) {
  return (
    <li className="grid min-w-0 gap-3 px-4 py-3 lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-5">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground" title={model.name}>{model.name}</span>
          {isNewlyFree(model) ? <Badge variant="highlight">New</Badge> : null}
          {!model.connected ? <Badge variant="warning">No account</Badge> : null}
          <UsedIn names={model.usedIn} />
        </div>
        <CopyId id={model.id} />
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="text-[13px] text-w-90">{model.sourceName}</span>
        <span className="text-[12px] text-muted">{formatContext(model.context)} context</span>
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="text-[12px] text-w-70">Free since: {freeSinceText(model)}</span>
        {model.expiresAt ? <span className="text-[12px] text-warning">Ends {formatDateTime(model.expiresAt)}</span> : <Features model={model} />}
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <FreeLimit model={model} limits={limits} />
        <TestResult test={model.test} />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => onTest(model)} loading={testing} disabled={!model.connected}>Test</Button>
        <Button size="sm" variant="secondary" onClick={() => onAdd(model)} disabled={!model.connected}>Use in combo</Button>
      </div>
    </li>
  );
}

export default function FreeModelsClient() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const { limits, reload: reloadLimits } = useFreeLimits();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [checking, setChecking] = useState(false);
  const [testing, setTesting] = useState("");
  const [adding, setAdding] = useState(null);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const notify = useNotificationStore();

  const load = useCallback(async () => {
    try {
      setData(await request());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const check = async () => {
    setChecking(true);
    try {
      const [next] = await Promise.all([post({ action: "check" }), reloadLimits(true)]);
      setData(next);
      notify.success("Catalogs checked");
    } catch (error) {
      notify.error(error.message);
    } finally {
      setChecking(false);
    }
  };

  const test = async (model) => {
    setTesting(model.id);
    try {
      const result = await post({ action: "test", id: model.id });
      setData((prev) => ({ ...prev, models: prev.models.map((m) => (m.id === model.id ? { ...m, test: result } : m)) }));
      reloadLimits(true);
    } catch (error) {
      notify.error(error.message);
    } finally {
      setTesting("");
    }
  };

  const setAlerts = async (enabled) => {
    setSavingAlerts(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ freeModelAlerts: { enabled } }),
      });
      if (!res.ok) throw new Error("save");
      setData((prev) => ({ ...prev, alerts: { ...prev.alerts, enabled } }));
    } catch {
      notify.error("The setting could not be saved");
    } finally {
      setSavingAlerts(false);
    }
  };

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (data?.models || []).filter((m) => (source === "all" || m.source === source) && (!needle || `${m.name} ${m.id}`.toLowerCase().includes(needle)));
  }, [data, query, source]);

  const checkedAt = (data?.sources || []).map((s) => s.checkedAt).filter(Boolean).sort()[0];
  const broken = (data?.sources || []).filter((s) => s.error);
  const canAlert = (data?.alerts?.webhooks || 0) > 0;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Free models"
        count={data?.models.length}
        description="Models that cost nothing right now. Checked every hour, changes also show up under History."
        actions={(
          <>
            {data ? <span className="text-[12px] text-muted">{checkedAt ? `Checked ${formatAgo(checkedAt)}` : "Not checked yet"}</span> : null}
            <Button size="sm" variant="secondary" icon="refresh" onClick={check} loading={checking}>Check now</Button>
          </>
        )}
      />

      {failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <span>The free models could not be loaded.</span>
          <Button size="sm" variant="ghost" onClick={load}>Retry</Button>
        </div>
      ) : null}
      {broken.length ? <p className="text-[13px] text-warning">Last check failed for {broken.map((s) => s.name).join(", ")}. The list shows the previous state.</p> : null}

      {!data ? (failed ? null : (
        <div className="flex flex-col gap-3" role="status" aria-busy="true">
          <span className="sr-only">Loading free models</span>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      )) : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="w-full lg:w-64">
              <Input type="search" icon="search" aria-label="Search free models" placeholder="Search name or id..." value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <SegmentedControl value={source} onChange={setSource} options={[{ value: "all", label: "All" }, ...data.sources.map((s) => ({ value: s.id, label: s.name }))]} />
            <div className="flex items-center gap-2 lg:ml-auto">
              <Toggle size="sm" label="Tell me on Discord" checked={data.alerts.enabled} onChange={setAlerts} disabled={savingAlerts || (!canAlert && !data.alerts.enabled)} />
              {!canAlert ? <Link href="/dashboard/profile?section=notifications" className="text-[12px] text-muted hover:text-foreground hover:underline">Add a webhook first</Link> : null}
            </div>
          </div>

          <Card padding="none" className="min-w-0">
            {shown.length ? (
              <ul className="flex flex-col divide-y divide-w-5">
                {shown.map((model) => <ModelRow key={model.id} model={model} limits={limits} testing={testing === model.id} onTest={test} onAdd={setAdding} />)}
              </ul>
            ) : (
              <EmptyState
                icon="redeem"
                title={data.models.length ? "No match" : "No free models found yet"}
                description={data.models.length ? "Change the search or the provider." : "Start the first check, it takes a few seconds."}
                actionLabel={data.models.length ? undefined : "Check now"}
                onAction={data.models.length ? undefined : check}
              />
            )}
          </Card>

          {data.ended.length ? (
            <Card title="No longer free, last 30 days" padding="none" className="min-w-0">
              <ul className="flex flex-col divide-y divide-w-5">
                {data.ended.map((model) => (
                  <li key={model.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                    <span className="text-[13px] font-medium text-foreground">{model.name}</span>
                    <span className="break-all font-mono text-[12px] text-w-70">{model.id}</span>
                    {model.usedIn.length ? <Badge variant="warning">Still in {model.usedIn.join(", ")}</Badge> : null}
                    <span className="text-[12px] text-muted sm:ml-auto">Ended {formatDateTime(model.endedAt)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}

      {adding ? (
        <AddToComboModal
          model={adding}
          onClose={() => setAdding(null)}
          onAdded={(name) => { setAdding(null); notify.success(`Added to ${name}`); load(); }}
        />
      ) : null}
    </div>
  );
}
