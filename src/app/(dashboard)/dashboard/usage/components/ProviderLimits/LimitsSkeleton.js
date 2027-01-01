"use client";

import { PageHeader, Skeleton } from "@/shared/components/ui";

const PROVIDER_ROWS = [2, 3, 2, 3, 1, 1, 1];
const LIMIT_ROWS = [0, 1, 2, 3];
const MODEL_ROWS = [0, 1];

function StatusCell({ index }) {
  return (
    <div className={`flex flex-col gap-2 border-w-8 px-4 py-3 ${index ? "border-t sm:border-l sm:border-t-0" : ""}`}>
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-[18px] w-36" />
      <Skeleton className="h-3 w-28" />
    </div>
  );
}

export const LIMITS_TITLE = "Limits";
export const LIMITS_TEXT = "What is left, how long it lasts and what uses it";

export default function LimitsSkeleton() {
  return (
    <PageHeader title={LIMITS_TITLE} description={LIMITS_TEXT} actions={<><Skeleton className="h-7 w-24" /><Skeleton className="size-7" /></>}>
      <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading limits">
        <div className="grid grid-cols-1 border border-w-10 bg-surface sm:grid-cols-3">
          {[0, 1, 2].map((index) => <StatusCell key={index} index={index} />)}
        </div>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[420px_minmax(0,1fr)]">
          <div className="border border-w-10 bg-surface">
            <div className="h-8 border-b border-w-8" />
            {PROVIDER_ROWS.map((lines, row) => (
              <div key={row} className="border-b border-w-5 px-3 py-2.5 last:border-b-0">
                <div className="flex items-center gap-2.5">
                  <Skeleton className="size-7 shrink-0" />
                  <div className="flex flex-1 flex-col gap-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-2.5 w-16" /></div>
                  <div className="flex flex-col items-end gap-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-2.5 w-16" /></div>
                </div>
                {Array.from({ length: lines }, (_, line) => <Skeleton key={line} className="ml-[38px] mt-3 h-1.5" />)}
              </div>
            ))}
          </div>
          <div className="hidden border border-w-10 bg-surface lg:block">
            <div className="flex items-center gap-4 border-b border-w-8 px-4 py-3">
              <Skeleton className="size-10 shrink-0" />
              <div className="flex flex-1 flex-col gap-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-48" /></div>
              <Skeleton className="h-8 w-40" />
            </div>
            <div className="h-8 border-b border-w-8 bg-w-2" />
            {LIMIT_ROWS.map((row) => (
              <div key={row} className="grid h-11 grid-cols-[1fr_1.5fr_1fr_1fr] items-center gap-6 border-b border-w-5 px-4">
                <Skeleton className="h-3 w-20" /><Skeleton className="h-1.5 w-full" /><Skeleton className="h-3 w-24" /><Skeleton className="ml-auto h-3 w-16" />
              </div>
            ))}
            <div className="px-4 pb-2 pt-4"><Skeleton className="h-3 w-24" /></div>
            {MODEL_ROWS.map((row) => (
              <div key={row} className="flex h-14 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
                <Skeleton className="h-3 w-44" /><Skeleton className="h-1.5 flex-1" /><Skeleton className="h-7 w-28" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </PageHeader>
  );
}
