"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { CardSkeleton, PageHeader, SegmentedControl } from "@/shared/components/ui";
import dynamic from "next/dynamic";

const UsageStats = dynamic(() => import("@/shared/components/UsageStats"), { loading: () => <CardSkeleton /> });
const SavingsView = dynamic(() => import("../insights/InsightsClient"), { loading: () => <CardSkeleton /> });
const RequestDetailsTab = dynamic(() => import("./components/RequestDetailsTab"), { loading: () => <CardSkeleton /> });
const ProviderInsightsTab = dynamic(() => import("./components/providers/ProviderInsightsTab"), { loading: () => <CardSkeleton /> });
const ErrorsTab = dynamic(() => import("./components/ErrorsTab"), { loading: () => <CardSkeleton /> });
const HybridClsTab = dynamic(() => import("./components/HybridClsTab"), { loading: () => <CardSkeleton /> });

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "60d", label: "60D" },
  { value: "all", label: "All" },
];

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "providers", label: "Providers" },
  { value: "savings", label: "Savings" },
  { value: "hybrid-cls", label: "Hybrid CLS" },
  { value: "keys", label: "API Keys" },
  { value: "requests", label: "Requests" },
  { value: "errors", label: "Errors" },
];

const TAB_VALUES = TABS.map((t) => t.value);

export default function UsagePage() {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <UsageContent />
    </Suspense>
  );
}

function UsageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [period, setPeriod] = useState("today");

  const rawTab = searchParams.get("tab");
  const isLiveRedirect = rawTab === "live";

  useEffect(() => {
    if (isLiveRedirect) router.replace("/dashboard/live");
  }, [isLiveRedirect, router]);

  if (isLiveRedirect) return <CardSkeleton />;

  const normalizedTab = rawTab === "details" ? "requests" : rawTab;
  const activeTab = TAB_VALUES.includes(normalizedTab) ? normalizedTab : "overview";

  const handleTabChange = (value) => {
    if (value === activeTab) return;
    const params = new URLSearchParams(searchParams);
    params.set("tab", value);
    router.push(`/dashboard/usage?${params.toString()}`, { scroll: false });
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Usage"
        description="Requests, tokens and estimated cost across providers, models and keys."
        actions={
          activeTab !== "requests" && activeTab !== "providers" && activeTab !== "errors" ? (
            <SegmentedControl
              options={PERIODS}
              value={period}
              onChange={setPeriod}
              size="sm"
            />
          ) : null
        }
      >
        <SegmentedControl
          options={TABS}
          value={activeTab}
          onChange={handleTabChange}
          className="w-full sm:w-auto"
        />
      </PageHeader>

      {activeTab === "overview" && (
        <Suspense fallback={<CardSkeleton />}>
          <UsageStats period={period} setPeriod={setPeriod} hidePeriodSelector />
        </Suspense>
      )}
      {activeTab === "providers" && (
        <Suspense fallback={<CardSkeleton />}>
          <ProviderInsightsTab />
        </Suspense>
      )}
      {activeTab === "savings" && (
        <Suspense fallback={<CardSkeleton />}>
          <SavingsView period={period} />
        </Suspense>
      )}
      {activeTab === "hybrid-cls" && <HybridClsTab period={period} />}
      {activeTab === "keys" && (
        <Suspense fallback={<CardSkeleton />}>
          <UsageStats period={period} setPeriod={setPeriod} hidePeriodSelector initialTableView="apiKey" keysOnly />
        </Suspense>
      )}
      {activeTab === "requests" && <RequestDetailsTab />}
      {activeTab === "errors" && (
        <Suspense fallback={<CardSkeleton />}>
          <ErrorsTab />
        </Suspense>
      )}
    </div>
  );
}
