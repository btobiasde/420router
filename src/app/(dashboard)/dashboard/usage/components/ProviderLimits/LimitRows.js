"use client";

import { Button, Skeleton } from "@/shared/components/ui";
import { formatResetWhen } from "./utils";
import { clearsLabel, isGrantUsable, openGrants } from "./claudeResets";

const ROW_GRID = "@2xl:grid-cols-[minmax(100px,1fr)_minmax(150px,1.8fr)_minmax(128px,1.1fr)_80px_minmax(90px,1fr)_24px]";
const COLS = `${ROW_GRID} gap-x-4 px-4 items-center`;

const TONE_TEXT = { danger: "text-danger", warning: "text-warning", ok: "text-w-90", muted: "text-muted" };
const TONE_BAR = { danger: "bg-danger", warning: "bg-warning", ok: "bg-highlight", muted: "bg-w-40" };

const fullDate = (at) => {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return undefined;
  return date.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

const toneOf = (row) => TONE_TEXT[row.tone] || TONE_TEXT.ok;
const barOf = (row) => TONE_BAR[row.tone] || TONE_BAR.ok;

function resetInfo(row) {
  if (row.neverExpires) return { text: "never", short: "never" };
  if (row.expires && row.resetAt) {
    const at = Date.parse(row.resetAt);
    if (Number.isFinite(at)) {
      const day = new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
      return { text: `expires ${day}`, short: `expires ${day}`, title: fullDate(row.resetAt) };
    }
  }
  if (row.resetAt) {
    const when = formatResetWhen(row.resetAt);
    if (when) return { text: when, short: `resets ${when}`, title: fullDate(row.resetAt) };
  }
  if (row.detailUrl) return { href: row.detailUrl };
  return {};
}

function narrowUsed(usedText) {
  if (!usedText) return null;
  if (/(running|a day|a month)$/.test(usedText)) return usedText;
  return `${usedText} used`;
}

function Bar({ row }) {
  const left = Math.max(0, Math.min(100, Number(row.left) || 0));
  const hasStop = row.stopAt !== null && row.stopAt !== undefined;
  return (
    <div className="relative h-1.5 min-w-0 flex-1 overflow-hidden bg-w-10">
      <div className={`h-full ${barOf(row)}`} style={{ width: `${left}%` }} />
      {hasStop && (
        <span
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
          style={{ left: `${Math.max(0, Math.min(100, Number(row.stopAt) || 0))}%` }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function ResetCell({ info }) {
  if (info.href) {
    return (
      <a
        href={info.href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[12px] text-w-90 underline underline-offset-2 transition-[color] duration-150 ease-terminal hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        See details
      </a>
    );
  }
  if (!info.text) return <span className="text-[12px] text-muted">-</span>;
  return <span className="block truncate text-[12px] text-muted" title={info.title}>{info.text}</span>;
}

function PaceText({ row }) {
  if (!row.pace) return <span className="text-[12px] text-muted">-</span>;
  return <span className={`block truncate text-[12px] ${row.tone === "muted" ? "text-muted" : toneOf(row)}`} title={row.pace}>{row.pace}</span>;
}

function LimitRow({ account, row, onHideQuota }) {
  const tone = toneOf(row);
  const hasBar = row.left !== null && row.left !== undefined;
  const info = resetInfo(row);
  const canHide = Boolean(row.quota && onHideQuota);
  const usedNarrow = narrowUsed(row.usedText);
  return (
    <div className={`group border-b border-w-5 py-2.5 last:border-b-0 ${COLS} @2xl:grid @2xl:min-h-10 @2xl:items-center @2xl:py-1.5`}>
      <div className="@2xl:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-foreground" title={row.name}>{row.name}</p>
            {row.note && <p className="truncate text-[12px] text-muted" title={row.note}>{row.note}</p>}
          </div>
          {hasBar ? (
            <span className={`shrink-0 text-[13px] font-medium tabular-nums ${tone}`}>{row.leftText}</span>
          ) : (
            <span className={`shrink-0 text-[13px] font-medium ${row.tone === "muted" ? "text-muted" : "text-foreground"}`}>{row.leftText}</span>
          )}
        </div>
        {hasBar && <div className="mt-1.5 flex"><Bar row={row} /></div>}
        {(row.pace || info.href || info.short) && <div className="mt-1 flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate"><PaceText row={row} /></span>
          <span className="shrink-0 text-[12px] text-muted">
            {info.href ? (
              <a
                href={info.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-w-90 underline underline-offset-2 transition-[color] duration-150 ease-terminal hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
              >
                See details
              </a>
            ) : info.short}
          </span>
        </div>}
        {usedNarrow && <p className="mt-0.5 text-[12px] text-muted">{usedNarrow}</p>}
      </div>

      <div className="hidden min-w-0 @2xl:block">
        <p className="truncate text-[13px] font-medium text-foreground" title={row.name}>{row.name}</p>
        {row.note && <p className="truncate text-[12px] text-muted" title={row.note}>{row.note}</p>}
      </div>
      <div className="hidden min-w-0 @2xl:flex @2xl:items-center @2xl:gap-2">
        {hasBar ? (
          <>
            <Bar row={row} />
            <span className={`w-14 shrink-0 text-right text-[13px] font-medium tabular-nums ${tone}`}>{row.leftText}</span>
          </>
        ) : (
          <span className={`min-w-0 truncate text-left text-[13px] font-medium ${row.tone === "muted" ? "text-muted" : "text-foreground"}`} title={row.leftText}>{row.leftText}</span>
        )}
      </div>
      <div className="hidden min-w-0 @2xl:block"><PaceText row={row} /></div>
      <div className="hidden min-w-0 @2xl:block"><ResetCell info={info} /></div>
      <div className="hidden min-w-0 text-right @2xl:block">
        {row.usedText
          ? <span className="block truncate text-[12px] tabular-nums text-w-90" title={row.usedText}>{row.usedText}</span>
          : <span className="text-[12px] text-muted">-</span>}
      </div>
      <div className="hidden items-center justify-end @2xl:flex">
        {canHide && (
          <button
            type="button"
            onClick={() => onHideQuota(account.conn, row.quota)}
            className="inline-flex size-6 items-center justify-center text-muted opacity-0 transition-[background-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 group-hover:opacity-100 [@media(hover:none)]:hidden"
            title={`Hide ${row.name}`}
            aria-label={`Hide ${row.name}`}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">visibility_off</span>
          </button>
        )}
      </div>
    </div>
  );
}

function GrantRow({ grant, busy, onUse }) {
  const until = grant.endsAt ? new Date(grant.endsAt).toLocaleDateString("en-GB", { month: "short", day: "numeric" }) : null;
  const usable = isGrantUsable(grant);
  const count = grant.resetsLeft === 1 ? "1 limit reset" : `${grant.resetsLeft} limit resets`;
  const detail = [clearsLabel(grant.clears) && `refills ${clearsLabel(grant.clears)}`, until && `use by ${until}`].filter(Boolean).join(", ");
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-t border-w-8 px-4 py-2">
      <p className="min-w-0 text-[12px] text-w-90" title={grant.label || undefined}>
        <span className={`font-medium ${usable ? "text-highlight" : ""}`}>{count} {usable ? "ready" : "for when the limit is reached"}</span>
        {detail && <span className="text-muted">, {detail}</span>}
      </p>
      {usable && (
        <Button
          size="xs"
          variant="secondary"
          onClick={() => onUse(grant)}
          disabled={busy}
          className="h-8 shrink-0"
          aria-label={`Use reset: ${grant.label || grant.id}`}
        >
          Use
        </Button>
      )}
    </div>
  );
}

export function LimitHead() {
  return (
    <div className={`hidden h-8 items-center border-b border-w-8 bg-w-2 text-[12px] text-muted @2xl:grid ${COLS}`}>
      <span className="truncate">Limit</span>
      <span className="truncate">Left</span>
      <span className="truncate">At this pace</span>
      <span className="truncate">Resets</span>
      <span className="truncate text-right">Used</span>
      <span aria-hidden="true" />
    </div>
  );
}

export function AccountBlock({
  account,
  providerLabel,
  first,
  renderAccountBadges,
  renderAccountActions,
  onHideQuota,
  onShowQuota,
  onRetryAccount,
  onUseGrant,
  grantBusy,
}) {
  const rows = account.rows || [];
  const hidden = account.hidden || [];
  const plan = account.plan && account.plan !== account.name && account.plan !== providerLabel ? account.plan : null;
  const back = account.backAt ? formatResetWhen(account.backAt) : null;
  const blockedText = account.blocked ? (back ? `Used up, back ${back}` : "Used up") : null;
  const grants = account.conn?.provider === "claude" ? openGrants(account.resetCredits) : [];

  return (
    <div className={first ? "min-w-0" : "min-w-0 border-t border-w-10"}>
      <div className="flex items-center gap-2 border-b border-w-5 px-4 py-2">
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground" title={account.name}>{account.name}</span>
        {plan && <span className="min-w-0 truncate text-[12px] text-muted" title={plan}>{plan}</span>}
        {renderAccountBadges ? renderAccountBadges(account.conn) : null}
        {blockedText && <span className="min-w-0 truncate text-[12px] text-danger" title={blockedText}>{blockedText}</span>}
        {renderAccountActions ? <div className="ml-auto shrink-0">{renderAccountActions(account.conn)}</div> : null}
      </div>

      {account.loading ? (
        <div className="flex flex-col gap-2 px-4 py-3" role="status" aria-label="Loading limits">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : rows.length ? (
        rows.map((row) => <LimitRow key={row.key} account={account} row={row} onHideQuota={onHideQuota} />)
      ) : account.error ? (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-muted">
          <span title={account.error}>Could not load the limits of this account.</span>
          <Button size="xs" variant="secondary" className="h-8 shrink-0" onClick={() => onRetryAccount && onRetryAccount(account.conn)}>Retry</Button>
        </div>
      ) : hidden.length ? null : (
        <p className="px-4 py-3 text-[13px] text-muted">This provider does not report a limit.</p>
      )}

      {rows.length > 0 && account.message && <p className="px-4 pb-2 pt-1 text-[12px] text-muted">{account.message}</p>}

      {hidden.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-w-5 px-4 py-2 text-[12px] text-muted">
          <span className="shrink-0">Hidden:</span>
          {hidden.map((quota, index) => (
            <button
              key={quota.modelKey || quota.name || index}
              type="button"
              onClick={() => onShowQuota && onShowQuota(account.conn, quota)}
              className="h-8 max-w-full truncate border border-w-10 px-2 text-[12px] text-w-90 transition-[background-color,color] duration-150 ease-terminal hover:bg-w-5 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
              title={`Show ${quota.name || "limit"}`}
            >
              {quota.name || "Limit"}
            </button>
          ))}
        </div>
      )}

      {grants.map((grant) => (
        <GrantRow key={grant.id} grant={grant} busy={grantBusy} onUse={(g) => onUseGrant && onUseGrant(account.conn, g)} />
      ))}
    </div>
  );
}
