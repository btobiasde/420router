"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, CardSkeleton, EmptyState, Input, PageHeader } from "@/shared/components/ui";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

const SEARCH_FROM = 8;

export default function OperatorCombos() {
  const [combos, setCombos] = useState(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const { copied, copy } = useCopyToClipboard();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/combos", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setCombos((await res.json()).combos || []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const needle = query.trim().toLowerCase();
  const shown = (combos || []).filter((combo) => !needle || [combo.name, ...(combo.models || [])].join(" ").toLowerCase().includes(needle));

  return (
    <PageHeader title="Combos" description="Model groups that clients can call by name." count={combos?.length}>
      {failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
          Combos could not be loaded.
          <Button size="xs" variant="secondary" onClick={load}>Retry</Button>
        </div>
      ) : !combos ? <CardSkeleton /> : (
        <div className="flex flex-col gap-3">
          {combos.length > SEARCH_FROM ? (
            <Input icon="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search combos or models..." aria-label="Search combos" className="w-full sm:w-64" />
          ) : null}
          {shown.length ? (
            <ul className="divide-y divide-w-5 border border-w-10 bg-background">
              {shown.map((combo) => (
                <li key={combo.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-start md:gap-6">
                  <div className="flex shrink-0 items-center gap-1 md:w-56">
                    <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{combo.name}</span>
                    <Button size="xs" variant="ghost" icon={copied === combo.id ? "check" : "content_copy"} aria-label={`Copy ${combo.name}`} onClick={() => copy(combo.name, combo.id)} />
                  </div>
                  <ol className="flex min-w-0 flex-wrap gap-1.5">
                    {(combo.models || []).map((model, index) => (
                      <li key={`${model}-${index}`} className="break-all border border-w-10 bg-w-2 px-1.5 py-0.5 font-mono text-[12px] text-w-80">
                        <span className="mr-1.5 text-muted">{index + 1}</span>{model}
                      </li>
                    ))}
                  </ol>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon="layers" title={needle ? "No matching combos" : "No combos yet"} description={needle ? `Nothing matches "${query.trim()}".` : "An admin can create combos."} />
          )}
        </div>
      )}
    </PageHeader>
  );
}
