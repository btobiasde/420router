import { Suspense } from "react";
import LimitsSkeleton from "../usage/components/ProviderLimits/LimitsSkeleton";
import LimitsView from "./LimitsView";

export default function LimitsPage() {
  return (
    <Suspense fallback={<LimitsSkeleton />}>
      <LimitsView />
    </Suspense>
  );
}
