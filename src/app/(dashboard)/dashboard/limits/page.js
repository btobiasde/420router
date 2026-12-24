import { Suspense } from "react";
import { PageHeader, Skeleton } from "@/shared/components/ui";
import LimitsView from "./LimitsView";

function LimitsLoading() {
  return (
    <PageHeader title="Limits" description="Provider quota limits, remaining usage and reset windows">
      <div className="flex flex-col gap-4" aria-hidden="true">
        <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-2 bg-surface px-5 pb-5 pt-[18px]">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-3 w-28" />
            </div>
          ))}
        </div>
        <div className="border border-w-10 bg-surface">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex h-12 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-48" />
              <Skeleton className="ml-auto h-3 w-20" />
            </div>
          ))}
        </div>
      </div>
    </PageHeader>
  );
}

export default function LimitsPage() {
  return (
    <Suspense fallback={<LimitsLoading />}>
      <LimitsView />
    </Suspense>
  );
}
