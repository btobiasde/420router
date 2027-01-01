"use client";

import { CardSkeleton, PageHeader } from "@/shared/components/ui";
import useDashboardRole from "@/shared/hooks/useDashboardRole";
import ProviderLimits from "../usage/components/ProviderLimits";
import OperatorLimits from "../usage/components/ProviderLimits/OperatorLimits";

export default function LimitsView() {
  const role = useDashboardRole();
  if (!role) return <CardSkeleton />;
  if (role === "operator") return <OperatorLimits />;
  return (
    <PageHeader title="Limits" description="How much each account has left and when it resets">
      <ProviderLimits />
    </PageHeader>
  );
}
