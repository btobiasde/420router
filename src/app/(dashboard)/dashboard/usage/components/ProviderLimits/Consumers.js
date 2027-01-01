"use client";

import { Button, Skeleton } from "@/shared/components/ui";
import { formatInt } from "@/shared/utils/format";
import { ruleText } from "@/shared/utils/limitRuleModel.js";
import { formatResetWhen } from "./utils";

const ROW_GRID = "@2xl:grid-cols-[minmax(0,1.6fr)_minmax(96px,0.9fr)_64px_minmax(128px,1.2fr)_112px]";
const COLS = `${ROW_GRID} gap-x-4 px-4`;

const percent = (share) => (share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`);

function names(list, self = null) {
  const shown = (list || []).filter((entry) => entry.name !== self);
  if (!shown.length) return null;
  return shown.length === 1 ? shown[0].name : shown.map((entry) => `${entry.name} ${percent(entry.share)}`).join(", ");
}

function RuleLine({ rule, busy, onRemove }) {
  const until = formatResetWhen(rule.until);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-highlight">
      <span className="min-w-0 break-words">Rule: {ruleText(rule)}{until ? `, until ${until}` : ""}</span>
      <button
        type="button"
        onClick={() => onRemove(rule)}
        disabled={busy}
        className="text-muted underline underline-offset-2 transition-[color] duration-150 ease-terminal hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-w-70 disabled:opacity-50"
      >
        Remove
      </button>
    </p>
  );
}

function Row({ entry, rule, busy, onEdit, onRemove }) {
  const via = names(entry.via, entry.model);
  const keys = names(entry.keys);
  const efforts = names(entry.efforts);
  return (
    <li className="border-b border-w-5 last:border-b-0">
      <div className={`grid grid-cols-[minmax(0,1fr)_112px] items-center gap-x-4 gap-y-1.5 py-2.5 ${COLS}`}>
        <div className="col-start-1 row-start-1 min-w-0 @2xl:col-start-1">
          <p className="truncate text-[13px] font-medium text-foreground" title={entry.model}>{entry.model}</p>
          {(via || keys) && (
            <div className="flex min-w-0 flex-wrap gap-x-3 text-[12px] text-muted">
              {via && <span className="min-w-0 truncate" title={`as ${via}`}>as {via}</span>}
              {keys && <span className="min-w-0 truncate" title={`key ${keys}`}>key {keys}</span>}
            </div>
          )}
        </div>

        <Button
          size="xs"
          variant="secondary"
          onClick={() => onEdit(entry)}
          disabled={busy}
          className="col-start-2 row-start-1 h-8 justify-self-end whitespace-nowrap @2xl:col-start-5 @2xl:row-start-1"
        >
          {rule ? "Change rule" : "Limit or reroute"}
        </Button>

        <div
          className="col-span-2 col-start-1 row-start-2 flex min-w-0 items-center gap-2 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1"
          title={`${formatInt(entry.requests)} requests in the last 24 hours`}
        >
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden bg-w-10">
            <div className="h-full bg-w-70" style={{ width: `${Math.max(1, entry.share * 100)}%` }} />
          </div>
          <span className="w-10 shrink-0 text-right text-[12px] tabular-nums text-w-90">{percent(entry.share)}</span>
        </div>

        <p className="col-span-2 col-start-1 row-start-3 min-w-0 truncate @2xl:col-span-1 text-[12px] tabular-nums text-muted @2xl:col-start-3 @2xl:row-start-1 @2xl:text-right @2xl:text-[13px] @2xl:text-w-90" title={`${formatInt(entry.requests)} requests`}>
          {formatInt(entry.requests)}<span className="@2xl:hidden">{entry.requests === 1 ? " request" : " requests"}</span>
        </p>

        <p className={`col-span-2 col-start-1 row-start-4 min-w-0 truncate @2xl:col-span-1 @2xl:col-start-4 @2xl:row-start-1 ${efforts ? "text-[12px] text-w-90 @2xl:text-[13px]" : "text-[12px] text-muted"}`} title={efforts ? `Effort ${efforts}` : "No effort set"}>
          {efforts ? <><span className="@2xl:hidden">Effort </span>{efforts}</> : "No effort set"}
        </p>
      </div>
      {rule && (
        <div className="px-4 pb-2">
          <RuleLine rule={rule} busy={busy} onRemove={onRemove} />
        </div>
      )}
    </li>
  );
}

function Head() {
  return (
    <div className={`hidden h-8 items-center border-b border-w-8 bg-w-2 text-[12px] text-muted @2xl:grid ${COLS}`}>
      <span className="truncate">Model</span>
      <span className="truncate">Share</span>
      <span className="truncate text-right">Requests</span>
      <span className="truncate">Effort</span>
      <span aria-hidden="true" />
    </div>
  );
}

export default function Consumers({ usage, rules, status, busy, onEdit, onRemove, onRetry }) {
  const models = usage?.models || [];
  const ruleOf = (model) => rules.find((rule) => rule.model === model) || null;
  const idle = rules.filter((rule) => !models.some((entry) => entry.model === rule.model))
    .map((rule) => ({ model: rule.model, share: 0, requests: 0, efforts: [], via: [], keys: [], context: 0, outputShare: 0 }));
  const rows = [...models, ...idle];

  return (
    <div className="border-t border-w-10">
      <div className="flex flex-wrap items-baseline gap-x-2 px-4 pb-2 pt-3">
        <h3 className="text-[13px] font-medium text-foreground">What uses it</h3>
        <span className="text-[12px] text-muted">last 24 hours</span>
      </div>
      {status === "loading" ? (
        <div className="flex flex-col gap-2 px-4 py-3" role="status" aria-label="Loading"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-4 w-1/3" /></div>
      ) : status === "error" ? (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-muted">
          <span>Could not load what uses this provider.</span>
          <Button size="xs" variant="secondary" className="h-8 shrink-0" onClick={onRetry}>Retry</Button>
        </div>
      ) : rows.length ? (
        <>
          <Head />
          <ul>{rows.map((entry) => <Row key={entry.model} entry={entry} rule={ruleOf(entry.model)} busy={busy} onEdit={onEdit} onRemove={onRemove} />)}</ul>
          {usage?.otherModels > 0 && <p className="px-4 pb-3 text-[12px] text-muted">{usage.otherModels} more {usage.otherModels === 1 ? "model" : "models"} with almost no use</p>}
        </>
      ) : (
        <p className="px-4 py-3 text-[13px] text-muted">Nothing in the last 24 hours.</p>
      )}
    </div>
  );
}
