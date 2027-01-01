"use client";

import useDashboardRole from "@/shared/hooks/useDashboardRole";
import ProviderLimits from "../usage/components/ProviderLimits";
import LimitsSkeleton from "../usage/components/ProviderLimits/LimitsSkeleton";
import OperatorLimits from "../usage/components/ProviderLimits/OperatorLimits";

export default function LimitsView() {
  const role = useDashboardRole();
  if (!role) return <LimitsSkeleton />;
  return role === "operator" ? <OperatorLimits /> : <ProviderLimits />;
}
