"use client";

import { cn } from "@/shared/utils/cn";
import { formatResetTime } from "./utils";

const getTone = (remainingPercentage) => {
  if (remainingPercentage > 70) return { text: "text-highlight", bg: "bg-highlight" };
  if (remainingPercentage >= 30) return { text: "text-warning", bg: "bg-warning" };
  return { text: "text-danger", bg: "bg-danger" };
};

const formatResetTimeDisplay = (resetTime) => {
  if (!resetTime) return null;

  try {
    const resetDate = new Date(resetTime);
    const now = new Date();
    const isToday = resetDate.toDateString() === now.toDateString();
    const isTomorrow = resetDate.toDateString() === new Date(now.getTime() + 86400000).toDateString();

    const timeStr = resetDate.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    if (isToday) return `Today, ${timeStr}`;
    if (isTomorrow) return `Tomorrow, ${timeStr}`;

    return resetDate.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return null;
  }
};

export default function QuotaProgressBar({
  percentage = 0,
  label = "",
  used = 0,
  total = 0,
  unlimited = false,
  resetTime = null,
  recurring = true,
}) {
  const tone = getTone(percentage);
  const countdown = formatResetTime(resetTime);
  const resetDisplay = formatResetTimeDisplay(resetTime);
  const resetWord = recurring ? "Reset" : "Expires";
  const remaining = percentage;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium text-w-90">{label}</span>
        <span className={cn("font-mono text-[12px]", tone.text)}>{remaining}%</span>
      </div>

      {!unlimited && (
        <div className="h-1.5 overflow-hidden bg-w-10">
          <div
            className={cn("h-full transition-[background-color,border-color,color,opacity] duration-300", tone.bg)}
            style={{ width: `${Math.min(remaining, 100)}%` }}
          />
        </div>
      )}

      <div className="flex items-center justify-between font-mono text-[11px] text-muted">
        <span>
          {used.toLocaleString()} / {total.toLocaleString()} requests
        </span>
        {countdown !== "-" && (
          <span>
            {resetWord} in {countdown}
          </span>
        )}
      </div>

      {resetDisplay && (
        <div className="font-mono text-[11px] text-faint">
          {resetWord} at {resetDisplay}
        </div>
      )}
    </div>
  );
}
