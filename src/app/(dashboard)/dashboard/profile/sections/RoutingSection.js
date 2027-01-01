"use client";

import { useEffect, useState } from "react";
import { Card, Input, Toggle } from "@/shared/components/ui";

function clampLimit(value, max) {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) return null;
  return Math.min(Math.max(parsed, 1), max);
}

function StickyLimitInput({ value, max, onCommit, disabled }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = async () => {
    const next = clampLimit(draft, max);
    if (next === null) {
      setDraft(String(value));
      return;
    }
    if (next === value) {
      setDraft(String(next));
      return;
    }
    const ok = await onCommit(next);
    if (!ok) setDraft(String(value));
  };

  return (
    <Input
      type="number"
      min="1"
      max={max}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      disabled={disabled}
      className="w-16 shrink-0 sm:w-20"
      inputClassName="text-center tabular-nums"
    />
  );
}

export default function RoutingSection({
  settings,
  loading,
  routingBusy,
  updateFallbackStrategy,
  updateComboStrategy,
  updateStickyLimit,
  updateComboStickyLimit,
}) {
  const roundRobin = settings.fallbackStrategy === "round-robin";
  const comboRoundRobin = settings.comboStrategy === "round-robin";
  const sticky = settings.stickyRoundRobinLimit || 3;
  const comboSticky = settings.comboStickyRoundRobinLimit || 1;

  return (
    <Card id="routing-strategy" className="flex h-full scroll-mt-24 flex-col">
      <div className="mb-4 flex items-center gap-3">
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">route</span>
        </div>
        <h3 className="text-[13px] font-medium tracking-tight">Routing Strategy</h3>
      </div>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">Round Robin</p>
            <p className="text-xs text-w-70">Cycle through accounts to distribute load</p>
          </div>
          <Toggle
            aria-label="Round Robin"
            checked={roundRobin}
            onChange={() => updateFallbackStrategy(roundRobin ? "fill-first" : "round-robin")}
            disabled={loading || routingBusy.fallback}
          />
        </div>

        {roundRobin && (
          <div id="sticky-limit" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3 border-t border-w-10 pt-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-foreground">Sticky Limit</p>
              <p className="text-xs text-w-70">Calls per account before switching</p>
            </div>
            <StickyLimitInput value={sticky} max={10} onCommit={updateStickyLimit} disabled={loading || routingBusy.sticky} />
          </div>
        )}

        <div id="combo-round-robin" className="flex scroll-mt-24 flex-wrap items-start justify-between gap-3 border-t border-w-10 pt-4">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">Combo Round Robin</p>
            <p className="text-xs text-w-70">Cycle through providers in combos instead of always starting with the first</p>
          </div>
          <Toggle
            aria-label="Combo Round Robin"
            checked={comboRoundRobin}
            onChange={() => updateComboStrategy(comboRoundRobin ? "fallback" : "round-robin")}
            disabled={loading || routingBusy.combo}
          />
        </div>

        {comboRoundRobin && (
          <div id="combo-sticky-limit" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3 border-t border-w-10 pt-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-foreground">Combo Sticky Limit</p>
              <p className="text-xs text-w-70">Calls per combo model before switching</p>
            </div>
            <StickyLimitInput value={comboSticky} max={100} onCommit={updateComboStickyLimit} disabled={loading || routingBusy.comboSticky} />
          </div>
        )}

        <p className="border-t border-w-10 pt-3 text-xs text-w-70">
          {roundRobin
            ? `Requests rotate across all available accounts with ${sticky} calls per account.`
            : "Accounts are used in priority order."}
          {comboRoundRobin
            ? ` Combos rotate after ${comboSticky} call${comboSticky === 1 ? "" : "s"} per model.`
            : " Combos always start with the first model."}
        </p>
      </div>
    </Card>
  );
}
