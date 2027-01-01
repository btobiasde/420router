"use client";

import HoverCard from "@/shared/components/HoverCard";
import { formatAgo, formatDateTime, formatInt, formatMs, formatTime } from "@/shared/utils/format";
import { cn } from "@/shared/utils/cn";
import { formatContext, formatDate } from "../components/modelFormat";
import { freeSinceText } from "./freeFormat";

const LOW_SHARE = 0.2;
const RING = 2 * Math.PI * 6;

function Ring({ share, tone }) {
  return (
    <svg viewBox="0 0 16 16" className={cn("size-4 shrink-0 -rotate-90", tone)} aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" stroke="var(--color-w-16)" strokeWidth="2.5" />
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={`${RING * share} ${RING}`} />
    </svg>
  );
}

const Icon = ({ name, tone }) => <span aria-hidden="true" className={cn("material-symbols-outlined text-[16px] leading-none", tone)}>{name}</span>;

export function limitState(model, limits) {
  const source = limits?.sources?.[model.source];
  if (!source) return null;
  if (source.kind === "daily") {
    if (!source.known) return { kind: "daily", source, text: "Limit unknown", icon: "info", tone: "text-icon" };
    const share = source.limit > 0 ? source.remaining / source.limit : 0;
    const tone = source.remaining === 0 ? "text-danger" : share <= LOW_SHARE ? "text-warning" : "text-highlight";
    return { kind: "daily", source, share, tone, text: source.remaining === 0 ? "Used up today" : `${formatInt(source.remaining)} of ${formatInt(source.limit)} left` };
  }
  if (source.kind === "unknown") {
    const refusedAt = source.refusedAt?.[model.model] || null;
    return refusedAt
      ? { kind: "unknown", source, refusedAt, text: "Limit reached", icon: "block", tone: "text-danger" }
      : { kind: "unknown", source, text: "Limit not published", icon: "info", tone: "text-icon" };
  }
  return { kind: "plan", source, text: "No limit listed", icon: "check_circle", tone: "text-highlight" };
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-w-90">{children}</dd>
    </div>
  );
}

function DailyDetails({ source }) {
  return (
    <>
      <div aria-hidden="true" className="h-1.5 w-full bg-w-10"><div className="h-full bg-highlight" style={{ width: `${source.limit ? (source.remaining / source.limit) * 100 : 0}%` }} /></div>
      <dl className="flex flex-col gap-1">
        <Row label="Left today"><span className="font-mono">{formatInt(source.remaining)}</span></Row>
        <Row label="Used today"><span className="font-mono">{formatInt(source.used)} of {formatInt(source.limit)}</span></Row>
        <Row label="Resets">{formatDateTime(source.resetsAt)}</Row>
        <Row label="Speed limit">{source.perMinute} requests per minute</Row>
      </dl>
      <div className="flex flex-col gap-1 border-t border-w-8 pt-2">
        <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">{source.accounts.length === 1 ? "Account" : `${source.accounts.length} accounts`}</p>
        <ul className={cn("grid gap-x-4 gap-y-0.5", source.accounts.length > 6 && "grid-cols-2")}>
          {source.accounts.map((account) => (
            <li key={account.name} className="flex min-w-0 justify-between gap-2">
              <span className="truncate text-w-70">{account.name}</span>
              {account.error
                ? <span className="shrink-0 text-warning">{account.error}</span>
                : <span className={cn("shrink-0 font-mono", account.remaining === 0 ? "text-danger" : "text-w-90")}>{account.remaining}/{account.limit}</span>}
            </li>
          ))}
        </ul>
      </div>
      <p className="text-muted">Shared by all free OpenRouter models. OpenRouter raises it to 1,000 a day per account after 10 credits were bought once. It may also slow down several accounts together.</p>
    </>
  );
}

function Details({ model, state, requests }) {
  return (
    <div className="flex flex-col gap-2.5 text-[12px] leading-4">
      <div>
        <p className="text-[13px] font-medium text-foreground">{model.name}</p>
        <p className="break-all font-mono text-[11px] text-muted">{model.id}</p>
      </div>
      {state.kind === "daily" && state.source.known ? <DailyDetails source={state.source} /> : null}
      {state.kind === "daily" && !state.source.known ? <p className="text-w-90">OpenRouter did not answer for any account, so the limit is unknown right now.</p> : null}
      {state.kind === "unknown" ? (
        <p className="text-w-90">
          {state.refusedAt
            ? `OpenCode refused the last request ${formatAgo(state.refusedAt)} (${formatTime(state.refusedAt)}): free usage limit reached. It does not say when it opens again.`
            : "OpenCode has a limit for free models but publishes neither the number nor what is left. As soon as it refuses a request, you see it here."}
        </p>
      ) : null}
      {state.kind === "plan" ? <p className="text-w-90">OpenCode Go lists no limit for its free models. They stay usable even when the plan allowance is used up.</p> : null}
      <dl className="flex flex-col gap-1 border-t border-w-8 pt-2">
        <Row label="Your requests today"><span className="font-mono">{formatInt(requests)}</span></Row>
        <Row label="Last test">{model.test ? `${model.test.ok ? `Works, ${formatMs(model.test.latencyMs)}` : model.test.status === 429 ? "Limit reached" : "No answer"}, ${formatAgo(model.test.at)}` : "Not tested"}</Row>
        <Row label="Context">{formatContext(model.context)}</Row>
        <Row label="Released">{formatDate(model.releaseDate)}</Row>
        <Row label="Free since">{freeSinceText(model)}</Row>
        {model.expiresAt ? <Row label="Free until">{formatDateTime(model.expiresAt)}</Row> : null}
      </dl>
    </div>
  );
}

export default function FreeLimit({ model, limits, compact = false }) {
  if (limits === undefined) return <span className="skel h-4 w-20" role="status" aria-label="Loading limit" />;
  const state = limitState(model, limits);
  if (!state) return null;
  const requests = limits.requestsToday?.[`${model.source}|${model.model}`] || 0;
  return (
    <HoverCard
      label={`${model.name}: ${state.text}. Show details`}
      trigger={(
        <>
          {state.share === undefined ? <Icon name={state.icon} tone={state.tone} /> : <Ring share={state.share} tone={state.tone} />}
          <span className={cn("text-[12px]", state.tone === "text-danger" ? "text-danger" : "text-w-70", compact && "hidden sm:inline")}>{state.text}</span>
        </>
      )}
    >
      <Details model={model} state={state} requests={requests} />
    </HoverCard>
  );
}
