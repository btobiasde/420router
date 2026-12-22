"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, EmptyState, SegmentedControl, Select } from "@/shared/components/ui";
import CopyId from "./CopyId";
import { formatContext, formatDate } from "./modelFormat";

const STEP = 15;
const VISIBLE_IDS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

function groupOf(date) {
  const age = (Date.now() - Date.parse(date)) / DAY_MS;
  if (age <= 7) return "This week";
  if (age <= 30) return "This month";
  return "Earlier";
}

function Status({ release }) {
  const [open, setOpen] = useState(false);
  const ready = release.available.filter((hit) => hit.connected);
  if (ready.length > 0) {
    const shown = open ? ready : ready.slice(0, VISIBLE_IDS);
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <Badge variant="highlight" dot className="self-start">Ready</Badge>
        {shown.map((hit) => <CopyId key={hit.id} id={hit.id} />)}
        {ready.length > VISIBLE_IDS ? (
          <Button variant="ghost" size="xs" className="self-start" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? "Show fewer ids" : `${ready.length - VISIBLE_IDS} more`}
          </Button>
        ) : null}
      </div>
    );
  }
  const first = release.available[0];
  if (first) {
    return (
      <Link
        href={`/dashboard/providers/${encodeURIComponent(first.provider)}`}
        className="inline-flex min-w-0 items-center gap-1 text-[12px] font-medium text-w-90 hover:text-foreground hover:underline"
      >
        <span className="truncate">Add an account: {first.providerName}</span>
        <span aria-hidden="true" className="material-symbols-outlined text-[14px]">arrow_forward</span>
      </Link>
    );
  }
  return <Badge className="self-start">Not supported yet</Badge>;
}

export default function ReleaseList({ releases }) {
  const [filter, setFilter] = useState("all");
  const [maker, setMaker] = useState("all");
  const [limit, setLimit] = useState(STEP);

  const makers = useMemo(() => [...new Set(releases.map((r) => r.maker))].sort((a, b) => a.localeCompare(b)), [releases]);
  const filtered = useMemo(
    () => releases.filter((r) => (filter === "all" || r.available.some((hit) => hit.connected)) && (maker === "all" || r.maker === maker)),
    [releases, filter, maker]
  );
  const shown = filtered.slice(0, limit);

  return (
    <Card title="New releases" padding="none">
      <div className="flex flex-col gap-2 border-b border-w-10 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          options={[{ value: "all", label: "All" }, { value: "ready", label: "Ready" }]}
          value={filter}
          onChange={(value) => { setFilter(value); setLimit(STEP); }}
          className="self-start"
        />
        <Select
          aria-label="Filter releases by maker"
          value={maker}
          onChange={(e) => { setMaker(e.target.value); setLimit(STEP); }}
          options={[{ value: "all", label: "All makers" }, ...makers.map((name) => ({ value: name, label: name }))]}
          className="w-full sm:w-52"
        />
      </div>
      {filtered.length === 0 ? (
        <EmptyState
          icon="deployed_code"
          title="No releases"
          description={releases.length === 0 ? "Release data appears after the model catalog has synced." : "No release matches these filters."}
        />
      ) : (
        <ul className="flex flex-col">
          {shown.map((release, index) => {
            const group = groupOf(release.releaseDate);
            const header = index === 0 || groupOf(shown[index - 1].releaseDate) !== group;
            return (
              <li key={`${release.maker}:${release.name}:${release.releaseDate}`} className="min-w-0 border-b border-w-5 last:border-b-0">
                {header ? <h4 className="ui-kicker border-b border-w-5 bg-w-2 px-4 py-1.5">{group}</h4> : null}
                <div className="grid min-w-0 gap-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:gap-4">
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <p className="truncate text-[13px] font-medium text-foreground" title={release.name}>{release.name}</p>
                      {release.isNew ? <Badge variant="highlight" size="sm">New</Badge> : null}
                    </div>
                    <p className="flex flex-wrap gap-x-3 font-mono text-[12px] text-muted">
                      <span>{release.maker}</span>
                      <span>{formatDate(release.releaseDate)}</span>
                      <span>{formatContext(release.context)} context</span>
                    </p>
                  </div>
                  <div className="flex min-w-0 flex-col justify-center">
                    <Status release={release} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {filtered.length > limit ? (
        <div className="flex justify-center border-t border-w-10 p-2">
          <Button variant="ghost" size="sm" onClick={() => setLimit((value) => value + STEP)}>Show more</Button>
        </div>
      ) : null}
    </Card>
  );
}
