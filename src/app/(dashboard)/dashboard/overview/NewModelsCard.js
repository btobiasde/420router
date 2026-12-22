"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/shared/components/ui";
import { fetchJson } from "@/shared/services/clientFetchCache";
import CopyId from "../models/components/CopyId";
import { formatDate } from "../models/components/modelFormat";

const LIMIT = 5;
const TTL_MS = 60 * 1000;

export default function NewModelsCard() {
  const [releases, setReleases] = useState([]);

  useEffect(() => {
    let active = true;
    fetchJson("/api/models/overview", { ttl: TTL_MS }).then((body) => {
      if (!active || !body?.success) return;
      setReleases(body.data.releases
        .map((release) => ({ ...release, ready: release.available.find((hit) => hit.connected) }))
        .filter((release) => release.ready)
        .slice(0, LIMIT));
    });
    return () => { active = false; };
  }, []);

  if (releases.length === 0) return null;

  return (
    <Card
      title="New models"
      padding="none"
      className="min-w-0"
      action={(
        <Link href="/dashboard/models" className="inline-flex items-center gap-1 text-[12px] font-medium text-w-90 hover:text-foreground">
          Open models
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">arrow_forward</span>
        </Link>
      )}
    >
      <ul className="flex flex-col divide-y divide-w-5">
        {releases.map((release) => (
          <li key={release.ready.id} className="grid min-w-0 gap-1.5 px-4 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center sm:gap-4">
            <div className="flex min-w-0 items-baseline justify-between gap-3 sm:justify-start">
              <span className="truncate text-[13px] font-medium text-foreground" title={release.name}>{release.name}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted">{formatDate(release.releaseDate)}</span>
            </div>
            <CopyId id={release.ready.id} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
