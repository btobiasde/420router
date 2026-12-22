"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ConfirmModal, EmptyState, PageHeader, SegmentedControl, Select, Skeleton } from "@/shared/components/ui";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";
import { useNotificationStore } from "@/store/notificationStore";
import ProbeResults from "./ProbeResults";
import ProbeTaskForm from "./ProbeTaskForm";
import ProbeTaskTable from "./ProbeTaskTable";
import { requestJson } from "./requestJson";
import { ALL, accountFilterOptions, filterRows } from "./probeHelpers";

const REFRESH_MS = 30 * 1000;
const WINDOWS = [
  { value: "day", label: "24H" },
  { value: "week", label: "7D" },
];

const notify = () => useNotificationStore.getState();

export default function ProbesClient() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [windowKey, setWindowKey] = useState("day");
  const [taskFilter, setTaskFilter] = useState(ALL);
  const [account, setAccount] = useState(ALL);
  const [busy, setBusy] = useState({});
  const [runningAll, setRunningAll] = useState(false);
  const [form, setForm] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [removal, setRemoval] = useState(null);
  const [removing, setRemoving] = useState(false);
  const requestRef = useRef(0);
  const formKey = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const get = (url) => requestJson(url, { cache: "no-store" }, "Failed to load probes");
      const [all, scoped] = await Promise.all([
        get("/api/probes"),
        taskFilter === ALL ? null : get(`/api/probes?taskId=${encodeURIComponent(taskFilter)}`),
      ]);
      if (request !== requestRef.current) return;
      setData(scoped ? { ...all.data, recent: scoped.data?.recent || [] } : all.data);
      setError("");
    } catch (e) {
      if (request === requestRef.current) setError(e.message || "Failed to load probes");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [taskFilter]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useVisiblePolling(load, REFRESH_MS);

  const tasks = useMemo(() => data?.tasks || [], [data]);
  const accountOptions = useMemo(() => accountFilterOptions(data?.accounts, taskFilter), [data, taskFilter]);
  const activeAccount = accountOptions.some((o) => o.value === account) ? account : ALL;
  const accounts = useMemo(() => filterRows(data?.accounts, taskFilter, activeAccount), [data, taskFilter, activeAccount]);
  const recent = useMemo(() => filterRows(data?.recent, taskFilter, activeAccount), [data, taskFilter, activeAccount]);
  const taskOptions = useMemo(
    () => [{ value: ALL, label: "All tasks" }, ...tasks.map((t) => ({ value: String(t.id), label: t.name }))],
    [tasks]
  );

  const setTaskBusy = (id, value) => setBusy((current) => ({ ...current, [id]: value }));

  async function run(taskId) {
    if (taskId === null) setRunningAll(true);
    else setTaskBusy(taskId, "run");
    try {
      const json = await requestJson("/api/probes/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(taskId === null ? {} : { taskId }),
      }, "Probe run failed");
      notify().success(json.message || "Probe run finished");
    } catch (e) {
      if (e.status === 409) notify().warning(e.message);
      else notify().error(e.message || "Probe run failed");
    } finally {
      if (taskId === null) setRunningAll(false);
      else setTaskBusy(taskId, null);
      await load();
    }
  }

  async function toggle(task) {
    setTaskBusy(task.id, "toggle");
    try {
      await requestJson(`/api/probes/tasks/${encodeURIComponent(task.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !task.enabled }),
      }, "Failed to update the task");
      notify().success(task.enabled ? "Task paused" : "Task resumed");
      await load();
    } catch (e) {
      notify().error(e.message || "Failed to update the task");
    } finally {
      setTaskBusy(task.id, null);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      await requestJson(`/api/probes/tasks/${encodeURIComponent(removal.id)}`, { method: "DELETE" }, "Failed to delete the task");
      notify().success("Task deleted");
      setRemoval(null);
      if (taskFilter === String(removal.id)) setTaskFilter(ALL);
      else await load();
    } catch (e) {
      notify().error(e.message || "Failed to delete the task");
    } finally {
      setRemoving(false);
    }
  }

  function openForm(mode, task = null) {
    formKey.current += 1;
    setForm({ key: formKey.current, mode, task });
    setFormOpen(true);
  }

  async function saved(message) {
    setFormOpen(false);
    notify().success(message);
    await load();
  }

  const host = data?.host;
  const filteredTask = tasks.find((t) => String(t.id) === taskFilter);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Probes"
        description="Scheduled probe tasks send a short prompt to a provider and measure time to first token and output tokens per second."
        actions={
          <>
            <SegmentedControl options={WINDOWS} value={windowKey} onChange={setWindowKey} size="sm" />
            {tasks.length ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => run(filteredTask ? filteredTask.id : null)}
                loading={filteredTask ? busy[filteredTask.id] === "run" : runningAll}
              >
                {filteredTask ? "Run now" : "Run all"}
              </Button>
            ) : null}
            <Button size="sm" icon="add" onClick={() => openForm("create")}>New task</Button>
          </>
        }
      />

      {error ? (
        <div className="border border-danger/30 bg-danger-soft px-4 py-2 text-[13px] text-danger" role="alert">{error}</div>
      ) : null}

      {loading && !data ? (
        <div className="flex flex-col gap-4" role="status" aria-label="Loading probes">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : !data ? (
        <EmptyState icon="speed" title="No probe data" description="The probes could not be loaded." actionLabel="Retry" onAction={load} />
      ) : !tasks.length ? (
        <EmptyState
          icon="speed"
          title="No probe tasks yet"
          description="A probe sends a short prompt to a provider on a schedule and records how fast and reliably it answers."
          actionLabel="New task"
          onAction={() => openForm("create")}
        />
      ) : (
        <>
          <ProbeTaskTable
            tasks={tasks}
            accounts={data.accounts}
            busy={busy}
            onToggle={toggle}
            onRun={(task) => run(task.id)}
            onEdit={(task) => openForm("edit", task)}
            onDuplicate={(task) => openForm("duplicate", task)}
            onDelete={setRemoval}
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="w-full sm:w-[260px]">
              <Select aria-label="Filter by task" options={taskOptions} value={taskFilter} onChange={(e) => { setTaskFilter(e.target.value); setAccount(ALL); }} />
            </div>
            <div className="w-full sm:w-[260px]">
              <Select aria-label="Filter by account" options={accountOptions} value={activeAccount} onChange={(e) => setAccount(e.target.value)} />
            </div>
          </div>
          <ProbeResults
            key={`${taskFilter}|${activeAccount}`}
            accounts={accounts}
            recent={recent}
            windowKey={windowKey}
            showTask={tasks.length > 1}
          />
          {host ? (
            <p className="font-mono text-[11px] text-faint">
              load {host.load1} / {host.load5} / {host.load15} on {host.cpus} cores - router cpu {host.router?.cpuPct ?? "-"}%
            </p>
          ) : null}
        </>
      )}

      {form ? (
        <ProbeTaskForm
          key={form.key}
          isOpen={formOpen}
          mode={form.mode}
          task={form.task}
          taskCount={tasks.length}
          onClose={() => setFormOpen(false)}
          onSaved={saved}
        />
      ) : null}

      <ConfirmModal
        isOpen={Boolean(removal)}
        onClose={() => setRemoval(null)}
        onConfirm={remove}
        loading={removing}
        title="Delete task"
        message={`Delete "${removal?.name || ""}"? The measurements of this task are deleted as well.`}
        confirmText="Delete"
      />
    </div>
  );
}
