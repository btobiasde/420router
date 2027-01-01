"use client";

import ProviderIcon from "@/shared/components/ProviderIcon";
import { Skeleton } from "@/shared/components/ui";
import Consumers from "./Consumers";
import { AccountBlock, LimitHead } from "./LimitRows";

const TONE_TEXT = { danger: "text-danger", warning: "text-warning", ok: "text-w-90", muted: "text-muted" };

const fmtTtft = (seconds) => (seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds)));

function SpeedButton({ speed, loading, onSpeed }) {
  if (loading) return <Skeleton className="h-9 w-44" />;
  const tps = speed?.tps || null;
  const ttft = speed?.ttft || null;
  return (
    <button
      type="button"
      onClick={onSpeed}
      title="Show the speed over time"
      className="-mx-2 flex min-w-0 flex-wrap items-start gap-x-5 gap-y-1 px-2 py-1 text-left transition-[background-color] duration-150 ease-terminal hover:bg-w-5 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
    >
      {tps ? (
        <>
          <span className="block min-w-0">
            <span className="block whitespace-nowrap text-[13px] font-medium tabular-nums text-foreground">{Math.round(tps.median)} tok/s</span>
            <span className="block whitespace-nowrap text-[12px] tabular-nums text-muted">{Math.round(tps.low)} to {Math.round(tps.high)} usual</span>
          </span>
          <span className="block min-w-0">
            <span className="block whitespace-nowrap text-[13px] font-medium tabular-nums text-foreground">{ttft ? `${fmtTtft(ttft.median)} s` : "-"}</span>
            <span className="block whitespace-nowrap text-[12px] text-muted">to first token</span>
          </span>
        </>
      ) : (
        <span className="text-[13px] text-muted">No speed yet</span>
      )}
    </button>
  );
}

export default function ProviderDetail({
  provider,
  speed,
  usage,
  usageStatus,
  rules,
  ruleBusy,
  onSpeed,
  onEditRule,
  onRemoveRule,
  onRetryUsage,
  onBack,
  renderAccountActions,
  renderAccountBadges,
  onHideQuota,
  onShowQuota,
  onUseGrant,
  onRetryAccount,
  grantBusy,
}) {
  const accounts = provider.accounts || [];
  return (
    <section aria-label={provider.label} className="min-w-0 border border-w-10 bg-surface @container">
      <button
        type="button"
        onClick={onBack}
        className="flex h-10 w-full items-center gap-2 border-b border-w-8 px-4 text-[13px] font-medium text-w-90 transition-[background-color,color] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 lg:hidden"
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
        All providers
      </button>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-w-8 px-4 py-3">
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden bg-w-5">
            <ProviderIcon src={provider.iconSrc || `/providers/${provider.provider}.png`} alt="" size={28} className="object-contain" fallbackText={provider.label.slice(0, 2).toUpperCase()} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[16px] font-medium text-foreground" title={provider.label}>{provider.label}</h2>
            <p className="min-w-0 truncate text-[13px]">
              <span className={TONE_TEXT[provider.tone] || "text-w-90"}>{provider.status}</span>
              {provider.detail && <span className="text-muted">{", "}{provider.detail}</span>}
            </p>
          </div>
        </div>
        <div className="min-w-0 max-w-full">
          <SpeedButton speed={speed} loading={usageStatus === "loading"} onSpeed={onSpeed} />
        </div>
      </div>

      <LimitHead />

      {accounts.map((account, index) => (
        <AccountBlock
          key={account.id}
          account={account}
          providerLabel={provider.label}
          first={index === 0}
          renderAccountBadges={renderAccountBadges}
          renderAccountActions={renderAccountActions}
          onHideQuota={onHideQuota}
          onShowQuota={onShowQuota}
          onRetryAccount={onRetryAccount}
          onUseGrant={onUseGrant}
          grantBusy={grantBusy}
        />
      ))}

      <Consumers
        usage={usage}
        rules={rules}
        status={usageStatus}
        busy={ruleBusy}
        onEdit={onEditRule}
        onRemove={onRemoveRule}
        onRetry={onRetryUsage}
      />
    </section>
  );
}
