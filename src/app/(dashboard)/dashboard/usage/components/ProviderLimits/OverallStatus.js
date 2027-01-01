"use client";

import { Skeleton } from "@/shared/components/ui";
import { RUNWAY_TONES } from "./runwayParts";
import { formatResetWhen } from "./utils";

const CELL_LABELS = ["Ready now", "Next to run out", "Next refill"];
const CELL_PADDING = "min-w-0 px-4 py-3";
const CELL_BORDER = ["", "border-t border-w-8 sm:border-t-0 sm:border-l", "border-t border-w-8 sm:border-t-0 sm:border-l"];
const CELL_BUTTON = "block w-full text-left transition-[background-color,color] duration-150 ease-terminal hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70";
const LABEL_CLASS = "block truncate text-[12px] leading-4 text-muted";
const SUB_CLASS = "mt-0.5 block min-h-4 truncate text-[12px] leading-4 text-muted";

function nextTail(next) {
  const head = String(next.status || "").replace(/\s+left$/i, "");
  return head.charAt(0).toLowerCase() + head.slice(1);
}

function refillSub(refill) {
  return refill.provider.accounts.length > 1 ? refill.account.name : "comes back then";
}

export default function OverallStatus({ overall, onSelect }) {
  const loading = !overall || overall.loading;

  if (loading) {
    return (
      <div className="grid grid-cols-1 border border-w-10 bg-surface sm:grid-cols-3">
        {CELL_LABELS.map((label, index) => (
          <div key={label} className={`${CELL_PADDING} ${CELL_BORDER[index]}`}>
            <span className={LABEL_CLASS}>{label}</span>
            <Skeleton className="mt-1 h-5 w-24 max-w-full" />
            <Skeleton className="mt-0.5 h-4 w-32 max-w-full" />
          </div>
        ))}
      </div>
    );
  }

  const spentNames = overall.spent.map((provider) => provider.label).join(", ");
  const dotClass = overall.ready === overall.total ? "bg-highlight" : overall.ready === 0 ? "bg-danger" : "bg-warning";
  const readySub = overall.spent.length === 0
    ? "Nothing is used up"
    : `${spentNames} ${overall.spent.length === 1 ? "is" : "are"} used up`;

  const next = overall.next;
  const nextWhen = next ? formatResetWhen(next.endsAt) : null;
  const refill = overall.refill;

  const cells = [
    {
      label: CELL_LABELS[0],
      value: `${overall.ready} of ${overall.total} ${overall.total === 1 ? "provider" : "providers"}`,
      sub: readySub,
      dot: dotClass,
      tone: "text-foreground",
      provider: null,
    },
    {
      label: CELL_LABELS[1],
      value: next ? next.label : "Nothing soon",
      tail: next ? nextTail(next) : "",
      sub: next ? (nextWhen ? `until ${nextWhen}` : "") : "Every limit lasts until its reset",
      dot: null,
      tone: next ? RUNWAY_TONES[next.tone] || "text-foreground" : "text-foreground",
      provider: next,
    },
    {
      label: CELL_LABELS[2],
      value: refill ? refill.provider.label : "Nothing to wait for",
      tail: refill ? formatResetWhen(refill.at) || "" : "",
      sub: refill ? refillSub(refill) : "No account is used up",
      dot: null,
      tone: "text-foreground",
      provider: refill ? refill.provider : null,
    },
  ];

  return (
    <div className="grid grid-cols-1 border border-w-10 bg-surface sm:grid-cols-3">
      {cells.map((cell, index) => {
        const interactive = Boolean(cell.provider && onSelect);
        const className = `${CELL_PADDING} ${CELL_BORDER[index]} ${interactive ? CELL_BUTTON : ""}`.trim();
        const content = (
          <>
            <span className={LABEL_CLASS}>{cell.label}</span>
            <span className="mt-1 flex min-w-0 items-center gap-1.5">
              {cell.dot ? <span className={`size-2 shrink-0 ${cell.dot}`} aria-hidden="true" /> : null}
              <span className={`flex text-[15px] font-medium leading-5 min-w-0 ${cell.tone}`}>
                <span className="min-w-0 truncate" title={cell.value}>{cell.value}</span>
                {cell.tail ? <span className="shrink-0 whitespace-pre">, {cell.tail}</span> : null}
              </span>
            </span>
            <span className={SUB_CLASS} title={cell.sub}>{cell.sub}</span>
          </>
        );
        if (interactive) {
          return (
            <button
              key={cell.label}
              type="button"
              onClick={() => onSelect(cell.provider.provider)}
              aria-label={`Show ${cell.provider.label}`}
              className={className}
            >
              {content}
            </button>
          );
        }
        return <div key={cell.label} className={className}>{content}</div>;
      })}
    </div>
  );
}
