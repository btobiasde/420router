"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Card, Skeleton } from "@/shared/components/ui";
import { fetchJson } from "@/shared/services/clientFetchCache";
import CopyId from "../models/components/CopyId";
import { isNewlyFree } from "../models/free/freeFormat";
import FreeLimit from "../models/free/FreeLimit";
import useFreeLimits from "../models/free/useFreeLimits";

const LIMIT = 5;
const TTL_MS = 60 * 1000;

export default function FreeModelsCard() {
  const [data, setData] = useState(undefined);
  const { limits } = useFreeLimits();

  useEffect(() => {
    let active = true;
    fetchJson("/api/models/free", { ttl: TTL_MS })
      .then((body) => { if (active) setData(body?.success ? body.data : null); })
      .catch(() => { if (active) setData(null); });
    return () => { active = false; };
  }, []);

  const models = (data?.models || []).filter((model) => model.connected);

  return (
    <Card
      title={models.length ? `Free right now - ${models.length}` : "Free right now"}
      padding="none"
      className="min-w-0"
      action={(
        <Link href="/dashboard/models/free" className="inline-flex items-center gap-1 text-[12px] font-medium text-w-90 hover:text-foreground">
          Open free models
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">arrow_forward</span>
        </Link>
      )}
    >
      {data === undefined ? (
        <div className="flex flex-col gap-3 p-4" role="status" aria-busy="true">
          <span className="sr-only">Loading free models</span>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-6 w-full" />)}
        </div>
      ) : models.length === 0 ? (
        <p className="px-4 py-6 text-[13px] text-muted">
          {data === null ? "The list could not be loaded." : "The first check runs shortly after the router starts."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-w-5">
          {models.slice(0, LIMIT).map((model) => (
            <li key={model.id} className="grid min-w-0 gap-1.5 px-4 py-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-[13px] font-medium text-foreground" title={model.name}>{model.name}</span>
                {isNewlyFree(model) ? <Badge variant="highlight">New</Badge> : null}
                <span className="ml-auto flex shrink-0"><FreeLimit model={model} limits={limits} /></span>
              </div>
              <CopyId id={model.id} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
