"use client";

import { formatInt } from "@/shared/utils/format";
import { useEffect, useMemo, useState } from "react";
import { formatResetTime, getRemainingPercentage } from "./utils";
import { RunwayNote, formatCredit } from "./runwayParts";

const PAGE_SIZE = 10;

function formatResetTimeDisplay(resetTime) {
  if (!resetTime) return null;

  try {
    const date = new Date(resetTime);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    let dayStr = "";
    if (date >= today && date < tomorrow) {
      dayStr = "Today";
    } else if (date >= tomorrow && date < new Date(tomorrow.getTime() + 24 * 60 * 60 * 1000)) {
      dayStr = "Tomorrow";
    } else {
      dayStr = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    const timeStr = date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    return `${dayStr}, ${timeStr}`;
  } catch {
    return null;
  }
}

function getTone(remainingPercentage) {
  if (remainingPercentage > 70) return { text: "text-highlight", bg: "bg-highlight" };
  if (remainingPercentage >= 30) return { text: "text-warning", bg: "bg-warning" };
  return { text: "text-danger", bg: "bg-danger" };
}

function sortQuotas(quotas, sortMode) {
  if (sortMode === "remaining-asc") {
    return [...quotas].sort((a, b) => a.remaining - b.remaining || a.name.localeCompare(b.name));
  }

  if (sortMode === "remaining-desc") {
    return [...quotas].sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name));
  }

  return quotas;
}

export default function QuotaTable({
  quotas = [],
  compact = false,
  sortMode = "default",
  showSortLabel = false,
  onHideQuota = null,
}) {
  const [page, setPage] = useState(1);

  const normalizedQuotas = useMemo(
    () => quotas.map((quota, index) => ({
      ...quota,
      index,
      remaining: getRemainingPercentage(quota),
    })),
    [quotas],
  );

  const sortedQuotas = useMemo(
    () => sortQuotas(normalizedQuotas, sortMode),
    [normalizedQuotas, sortMode],
  );

  const totalPages = Math.max(1, Math.ceil(sortedQuotas.length / PAGE_SIZE));

  useEffect(() => {
    setPage(1);
  }, [sortMode, quotas]);

  useEffect(() => {
    setPage((currentPage) => Math.min(currentPage, totalPages));
  }, [totalPages]);

  if (!quotas || quotas.length === 0) {
    return null;
  }

  const currentPageRows = sortedQuotas.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageStart = sortedQuotas.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const pageEnd = Math.min(page * PAGE_SIZE, sortedQuotas.length);

  const cellPad = compact ? "py-2 px-2" : "py-2.5 px-3";
  const nameText = compact ? "text-[12px]" : "text-[13px]";
  const resetPrimary = compact ? "text-[11px]" : "text-[12px]";
  const resetSecondary = compact ? "text-[10px] leading-tight" : "text-[11px]";
  const sortLabel = "Sorted by account remaining";
  const hasHideAction = typeof onHideQuota === "function";

  return (
    <div className="flex flex-col gap-2">
      {showSortLabel && (
        <div className="self-end border border-w-10 bg-w-5 px-2 py-0.5 font-mono text-[11px] text-muted">{sortLabel}</div>
      )}

      <div className="flex flex-col">
        {currentPageRows.map((quota) => {
          const isUnlimited = quota.unlimited === true;
          const isCreditBalance = quota.isCreditBalance === true;
          const tone = isCreditBalance
            ? { text: "text-foreground", bg: "bg-w-40" }
            : getTone(quota.colorPercentage ?? quota.remaining);
          const countdown = quota.neverExpires ? "-" : formatResetTime(quota.resetAt);
          const seeDetails = !quota.neverExpires && !quota.resetAt && Boolean(quota.detailUrl);
          const resetDisplay = quota.emptyMessage
            ? quota.emptyMessage
            : quota.neverExpires
              ? "Never expires"
              : seeDetails
                ? "See details"
                : formatResetTimeDisplay(quota.resetAt);
          const resetSecondaryText = seeDetails && quota.detailUrl ? quota.detailUrl : resetDisplay;
          const recurring = quota.recurring !== false;
          const countdownLabel = recurring ? `in ${countdown}` : `expires in ${countdown}`;

          const renderResetCell = (className) =>
            seeDetails ? (
              <a
                href={quota.detailUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${className} inline-flex items-center gap-0.5 text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground hover:underline`}
                title={`Open usage details: ${resetSecondaryText}`}
                aria-label={`Open usage details for ${quota.name}`}
              >
                {resetDisplay}
                <span className="material-symbols-outlined text-[12px]">open_in_new</span>
              </a>
            ) : (
              resetDisplay
            );

          return (
            <div
              key={`${quota.name}-${quota.index}`}
              className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-w-5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal last:border-b-0 hover:bg-w-2 ${cellPad}`}
            >
              <div className="flex min-w-0 basis-full items-center gap-1.5 sm:w-36 sm:basis-auto">
                {!isCreditBalance && (
                  <span className={`size-1.5 shrink-0 ${isUnlimited ? "bg-highlight" : tone.bg}`} aria-hidden="true" />
                )}
                <span className={`${nameText} truncate font-medium text-w-90`}>
                  {quota.name}
                </span>
              </div>

              <div className={`min-w-0 flex-1 ${compact ? "flex flex-col gap-0.5" : "flex flex-col gap-1"}`}>
                {!isUnlimited && !isCreditBalance && (
                  <div className={`${compact ? "h-1" : "h-1.5"} overflow-hidden bg-w-10`}>
                    <div
                      className={`h-full transition-[background-color,border-color,color,opacity] duration-300 ${tone.bg}`}
                      style={{ width: `${Math.min(quota.remaining, 100)}%` }}
                    />
                  </div>
                )}

                <div className={`flex min-w-0 items-center justify-between gap-1 font-mono ${compact ? "text-[10px]" : "text-[11px]"}`}>
                  <span
                    className="truncate text-muted"
                    title={
                      isUnlimited
                        ? `${formatInt(quota.used)} used, Unlimited`
                        : isCreditBalance
                          ? `Credit balance: ${formatCredit({ amount: quota.total, currency: quota.currency || "USD" })}`
                          : `${formatInt(quota.used)} / ${quota.total > 0 ? formatInt(quota.total) : "∞"}`
                    }
                  >
                    {isUnlimited
                      ? `${formatInt(quota.used)} used · Unlimited`
                      : isCreditBalance
                        ? `${formatCredit({ amount: quota.total, currency: quota.currency || "USD" })} left`
                        : quota.emptyMessage === "Live" ? `${quota.used} of ${quota.total} agents running` : `${formatInt(quota.used)} / ${quota.total > 0 ? formatInt(quota.total) : "∞"}${
                            quota.unit ? ` ${quota.unit}` : ""
                          }`}
                  </span>
                  <span className={`shrink-0 ${isUnlimited ? "text-highlight" : isCreditBalance ? "text-foreground" : tone.text}`}>
                    {isUnlimited ? "Unlimited" : isCreditBalance || quota.emptyMessage === "Live" ? "" : `${quota.remaining}%`}
                  </span>
                </div>
                <RunwayNote runway={quota.runway} className={`hidden sm:block ${compact ? "text-[11px] leading-4" : "text-[12px]"}`} />
              </div>

              <div className="min-w-0 shrink">
                {countdown !== "-" || resetDisplay ? (
                  compact ? (
                    <div className={`${resetPrimary} truncate font-medium text-w-90`} title={resetSecondaryText || ""}>
                      {countdown !== "-" ? countdownLabel : renderResetCell(resetPrimary)}
                    </div>
                  ) : (
                    <div className="min-w-0 space-y-0.5">
                      {countdown !== "-" && (
                        <div className={`${resetPrimary} truncate font-medium text-w-90`}>
                          {countdownLabel}
                        </div>
                      )}
                      {resetDisplay && (
                        <div className={`${resetSecondary} truncate text-muted`}>
                          {renderResetCell(resetSecondary)}
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className={`${resetPrimary} italic text-muted`}>N/A</div>
                )}
              </div>

              {hasHideAction && (
                <button
                  type="button"
                  onClick={() => onHideQuota(quota)}
                  className="inline-flex size-6 shrink-0 items-center justify-center text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground"
                  title="Hide this quota row"
                  aria-label={`Hide quota ${quota.name}`}
                >
                  <span className="material-symbols-outlined text-[14px]">visibility_off</span>
                </button>
              )}
              <RunwayNote runway={quota.runway} className="basis-full text-[11px] leading-4 sm:hidden" />
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 border border-w-10 bg-w-5 px-2 py-1.5 font-mono text-[10px] text-muted">
          <span>
            Showing {pageStart}-{pageEnd} of {sortedQuotas.length}
          </span>
          <div className="flex items-center gap-1.5">
            <span>
              Page {page} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
              disabled={page === 1}
              className="flex h-6 items-center border border-w-10 px-2 text-[11px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => setPage((currentPage) => Math.min(totalPages, currentPage + 1))}
              disabled={page === totalPages}
              className="flex h-6 items-center border border-w-10 px-2 text-[11px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
