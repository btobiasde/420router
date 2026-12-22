"use client";

import { useState } from "react";
import { Badge, Card, Input, Pagination, Toggle } from "@/shared/components/ui";
import RowMenu from "@/shared/components/RowMenu";
import { fmtDayClock, fmtTps, intervalText, taskMedian, taskStatus, taskTarget } from "./probeHelpers";

const PAGING_THRESHOLD = 10;

export default function ProbeTaskTable({ tasks, accounts, busy, onToggle, onRun, onEdit, onDuplicate, onDelete }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const paged = tasks.length > PAGING_THRESHOLD;
  const needle = paged ? query.trim().toLowerCase() : "";
  const found = needle
    ? tasks.filter((t) => [t.name, t.providerName, t.provider, t.accountName, t.model].some((v) => v?.toLowerCase().includes(needle)))
    : tasks;
  const current = Math.min(page, Math.max(1, Math.ceil(found.length / pageSize)));
  const rows = paged ? found.slice((current - 1) * pageSize, current * pageSize) : found;

  return (
    <Card padding="none" title="Probe tasks" subtitle="What is measured, and how often">
      {paged ? (
        <div className="border-b border-w-10 px-4 py-2">
          <Input
            id="probe-task-search"
            aria-label="Search tasks"
            icon="search"
            placeholder="Search tasks"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            className="w-full sm:w-[260px]"
          />
        </div>
      ) : null}
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-w-10 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
                <th className="px-4 py-2 font-medium">On</th>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Target</th>
                <th className="px-4 py-2 font-medium">Interval</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Last run</th>
                <th className="px-4 py-2 font-medium">Next run</th>
                <th className="px-4 py-2 text-right font-medium">24H median</th>
                <th className="px-4 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((task) => {
                const target = taskTarget(task);
                const status = taskStatus(task);
                const pending = busy[task.id];
                return (
                  <tr key={task.id} className="border-b border-w-10 last:border-0 hover:bg-w-2">
                    <td className="px-4 py-2">
                      <Toggle
                        size="sm"
                        checked={task.enabled}
                        disabled={Boolean(pending)}
                        onChange={() => onToggle(task)}
                        aria-label={`${task.enabled ? "Pause" : "Resume"} ${task.name}`}
                      />
                    </td>
                    <td className="max-w-[200px] truncate px-4 py-2 font-medium text-foreground" title={task.name}>{task.name}</td>
                    <td className="px-4 py-2">
                      <div>{target.provider} - {target.account}</div>
                      <div className="font-mono text-[11px] text-w-70">{target.model}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">{intervalText(task.intervalSec)}</td>
                    <td className="px-4 py-2">
                      <Badge variant={pending === "run" ? "primary" : status.variant}>{pending === "run" ? "Running" : status.label}</Badge>
                      {status.detail ? <div className="mt-0.5 max-w-[240px] text-[11px] text-warning">{status.detail}</div> : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-w-70">{fmtDayClock(task.lastRunAt)}</td>
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-w-70">{fmtDayClock(task.nextRunAt)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right font-mono">{fmtTps(taskMedian(accounts, task.id))}</td>
                    <td className="px-4 py-2 text-right">
                      <RowMenu
                        label={`Actions for ${task.name}`}
                        items={[
                          { label: "Run now", icon: "play_arrow", disabled: task.running || Boolean(pending), onClick: () => onRun(task) },
                          { label: "Edit", icon: "edit", onClick: () => onEdit(task) },
                          { label: "Duplicate", icon: "content_copy", onClick: () => onDuplicate(task) },
                          { label: "Delete", icon: "delete", danger: true, onClick: () => onDelete(task) },
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="px-4 py-6 text-center font-mono text-[11px] text-w-70">No task matches this search.</div>
      )}
      {paged ? (
        <Pagination
          currentPage={current}
          pageSize={pageSize}
          totalItems={found.length}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          className="border-t border-w-5 px-4"
        />
      ) : null}
    </Card>
  );
}
