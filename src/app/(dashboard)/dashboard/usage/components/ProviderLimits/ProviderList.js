"use client";

import ProviderIcon from "@/shared/components/ProviderIcon";
import { formatResetWhen } from "./utils";
import { listLines } from "./limitsModel";
import { RUNWAY_TONES } from "./runwayParts";

const LINE_GRID = "grid grid-cols-[minmax(0,1fr)_56px_56px_72px] items-center gap-x-3 px-3";
const BAR_TONES = { danger: "bg-danger", warning: "bg-warning", ok: "bg-highlight", muted: "bg-w-40" };
const ROW_BUTTON = "relative block w-full min-w-0 border-b border-w-5 py-2.5 text-left transition-[background-color,color] duration-150 ease-terminal focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70";

function metaParts(provider, speed, ruleCounts) {
  const parts = [];
  if (provider.accounts.length > 1) parts.push({ text: `${provider.accounts.length} accounts` });
  const median = speed?.[provider.provider]?.tps?.median;
  if (typeof median === "number" && Number.isFinite(median)) parts.push({ text: `${Math.round(median)} tok/s` });
  const rules = Number(ruleCounts?.[provider.provider]) || 0;
  if (rules > 0) parts.push({ text: `${rules} rule${rules === 1 ? "" : "s"}`, highlight: true });
  return parts;
}

function barWidth(left) {
  return `${Math.max(0, Math.min(100, Number(left) || 0))}%`;
}

export default function ProviderList({ providers, selected, speed, ruleCounts, onSelect }) {
  return (
    <nav aria-label="Providers" className="@container min-w-0 border border-w-10 bg-surface">
      <div className={`${LINE_GRID} h-8 border-b border-w-8 text-[12px] leading-4 text-muted`}>
        <span className="min-w-0 truncate">Provider</span>
        <span aria-hidden="true" />
        <span className="text-right">Left</span>
        <span className="text-right">Resets</span>
      </div>
      <ul>
        {providers.map((provider) => {
          const active = selected === provider.provider;
          const { lines, more, unit } = listLines(provider);
          const meta = metaParts(provider, speed, ruleCounts);
          const metaTitle = meta.map((part) => part.text).join(", ");
          const loading = provider.state === "loading";
          return (
            <li key={provider.provider}>
              <button
                type="button"
                onClick={() => onSelect(provider.provider)}
                aria-current={active ? "true" : undefined}
                className={`${ROW_BUTTON} ${active ? "hover:bg-w-2 lg:bg-w-8 lg:hover:bg-w-8" : "hover:bg-w-2"}`}
              >
                {active ? <span className="absolute inset-y-0 left-0 hidden w-0.5 bg-foreground lg:block" aria-hidden="true" /> : null}
                <span className="flex min-w-0 items-center gap-2.5 px-3">
                  <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden bg-w-5">
                    <ProviderIcon src={provider.iconSrc} alt="" size={20} fallbackText={provider.label.slice(0, 2).toUpperCase()} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium leading-[18px] text-foreground" title={provider.label}>{provider.label}</span>
                    <span className="block min-h-4 truncate text-[12px] leading-4 text-muted" title={metaTitle}>
                      {meta.map((part, index) => (
                        <span key={part.text} className={part.highlight ? "text-highlight" : undefined}>
                          {index > 0 ? ", " : ""}
                          {part.text}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    {loading ? (
                      <span className="skel ml-auto block h-[18px] w-16" aria-hidden="true" />
                    ) : (
                      <span className={`block truncate text-[13px] font-medium leading-[18px] ${RUNWAY_TONES[provider.tone] || "text-muted"}`}>{provider.status}</span>
                    )}
                    {provider.detail ? (
                      <span className="block max-w-[170px] truncate text-[12px] leading-4 text-muted" title={provider.detail}>{provider.detail}</span>
                    ) : null}
                  </span>
                </span>
                {lines.map((line) => {
                  const resetText = formatResetWhen(line.resetAt) || "-";
                  const labelTitle = line.sub ? `${line.label}, ${line.sub.toLowerCase()}` : line.label;
                  return (
                    <span key={line.key} className={`${LINE_GRID} mt-1.5`}>
                      <span className="min-w-0 truncate text-[12px] leading-4 text-w-70 @min-[390px]:pl-[38px]" title={labelTitle}>
                        {line.label}
                        {line.sub ? <span className="text-muted">{`, ${line.sub.toLowerCase()}`}</span> : null}
                      </span>
                      {line.left === null ? (
                        <span aria-hidden="true" />
                      ) : (
                        <span className="block h-1 w-full bg-w-10" aria-hidden="true">
                          <span className={`block h-1 ${BAR_TONES[line.tone] || "bg-w-40"}`} style={{ width: barWidth(line.left) }} />
                        </span>
                      )}
                      <span className={`truncate text-right text-[12px] leading-4 tabular-nums ${RUNWAY_TONES[line.tone] || "text-w-90"}`} title={line.leftText}>{line.leftText}</span>
                      <span className="truncate text-right text-[12px] leading-4 tabular-nums text-muted" title={resetText === "-" ? undefined : resetText}>{resetText}</span>
                    </span>
                  );
                })}
                {more > 0 ? (
                  <span className="mt-1.5 block px-3 text-[12px] leading-4 text-muted">
                    <span className="block truncate @min-[390px]:pl-[38px]">+{more} more {unit}{more === 1 ? "" : "s"}</span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
