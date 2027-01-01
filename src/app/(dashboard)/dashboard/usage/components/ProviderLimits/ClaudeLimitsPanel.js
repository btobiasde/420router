"use client";

import PropTypes from "prop-types";
import { formatResetTime } from "./utils";
import { clearsLabel, isGrantUsable, openGrants } from "./claudeResets";
import { RunwayNote } from "./runwayParts";

function barTone(percent, severity) {
  if (severity === "critical" || percent >= 90) return "bg-danger";
  if (severity === "warning" || percent >= 70) return "bg-warning";
  return "bg-highlight";
}

function resetText(resetsAt) {
  if (!resetsAt) return null;
  const date = new Date(resetsAt);
  if (!Number.isFinite(date.getTime())) return null;
  const rel = formatResetTime(date);
  const abs = date.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  return rel && rel !== "-" ? `Resets in ${rel} · ${abs}` : `Resets ${abs}`;
}

const pct = (n) => `${Math.round(n)}%`;

function capPercentFor(caps, window) {
  if (caps?.enabled !== true) return null;
  const cap = caps[window];
  if (typeof cap !== "number" || !Number.isFinite(cap)) return null;
  return Math.max(0, Math.min(100, cap));
}

function cappedText(state) {
  if (!state?.capped) return null;
  const until = state.until ? new Date(state.until) : null;
  if (!until || !Number.isFinite(until.getTime())) return "Capped";
  const abs = until.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  return `Capped until ${abs}`;
}

function Bar({ label, value, segments = null, severity, markerPercent = null }) {
  return (
    <div
      className="relative flex h-1.5 w-full overflow-hidden bg-w-10"
      role="progressbar"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${label} ${Math.round(value)} percent used`}
    >
      {segments
        ? segments.map((s) => (
            <div key={s.key} className={s.className} style={{ width: `${Math.max(0, Math.min(100, s.value))}%` }} title={s.title} />
          ))
        : <div className={`h-full ${barTone(value, severity)}`} style={{ width: `${Math.min(100, value)}%` }} />}
      {typeof markerPercent === "number" && (
        <span
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
          style={{ left: `${markerPercent}%` }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

Bar.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.number.isRequired,
  segments: PropTypes.array,
  severity: PropTypes.string,
  markerPercent: PropTypes.number,
};

function LimitRow({ title, label, limit, segments = null, markerPercent = null, capped = null, note = null, hideReset = false }) {
  const percent = Number(limit.percent) || 0;
  const reset = hideReset ? null : resetText(limit.resetsAt);
  const tone = percent >= 90 ? "text-danger" : percent >= 70 ? "text-warning" : "text-w-90";
  return (
    <div className="flex min-w-0 flex-col gap-1 border-b border-w-5 px-2 py-2 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3 text-[12px]">
        <span className="min-w-0 truncate font-medium text-w-90">{title}</span>
        <span className={`shrink-0 font-mono text-[11px] tabular-nums ${tone}`}>{pct(percent)} used</span>
      </div>
      <Bar label={label} value={percent} segments={segments} severity={limit.severity} markerPercent={markerPercent} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[11px]">
        {capped ? <span className="font-medium text-danger">{capped}</span> : <RunwayNote runway={limit.runway} />}
        {reset && <span className="text-muted">{reset}</span>}
      </div>
      {note && <span className="text-[11px] text-muted">{note}</span>}
    </div>
  );
}

LimitRow.propTypes = {
  title: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  limit: PropTypes.object.isRequired,
  segments: PropTypes.array,
  markerPercent: PropTypes.number,
  capped: PropTypes.string,
  note: PropTypes.string,
  hideReset: PropTypes.bool,
};

function weeklyParts(weekly, scoped) {
  return scoped
    .filter((s) => typeof s.shareOfWeekly?.used === "number" && s.shareOfWeekly.used > 0)
    .map((s) => ({ name: s.model?.name || "Model", used: Math.min(s.shareOfWeekly.used, weekly.percent) }));
}

function weeklySegments(weekly, parts) {
  if (!parts.length) return null;
  const rest = Math.max(0, weekly.percent - parts.reduce((sum, part) => sum + part.used, 0));
  return [
    ...parts.map((part, index) => ({ key: part.name, value: part.used, className: index === 0 ? "h-full bg-highlight" : "h-full bg-w-40", title: `${part.name}: ${pct(part.used)} of weekly` })),
    { key: "__rest", value: rest, className: "h-full bg-w-20", title: `Other models: ${pct(rest)} of weekly` },
  ];
}

function ResetRow({ grant, busy, onUse }) {
  const until = grant.endsAt ? new Date(grant.endsAt).toLocaleDateString("en-GB", { month: "short", day: "numeric" }) : null;
  const usable = isGrantUsable(grant);
  const count = grant.resetsLeft === 1 ? "1 limit reset" : `${grant.resetsLeft} limit resets`;
  const detail = [clearsLabel(grant.clears) && `refills ${clearsLabel(grant.clears)}`, until && `use by ${until}`].filter(Boolean).join(", ");
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-t border-w-8 px-2 py-2">
      <p className="min-w-0 text-[12px] text-w-90" title={grant.label || undefined}>
        <span className={`font-medium ${usable ? "text-highlight" : ""}`}>{count} {usable ? "ready" : "for when the limit is reached"}</span>
        {detail && <span className="text-muted">, {detail}</span>}
      </p>
      {onUse && usable && (
        <button
          type="button"
          onClick={() => onUse(grant)}
          disabled={busy}
          className="h-7 shrink-0 border border-w-10 bg-surface-2 px-2 text-[11px] font-medium text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 disabled:cursor-not-allowed disabled:opacity-50"
          aria-label={`Use reset: ${grant.label || grant.id}`}
        >
          Use
        </button>
      )}
    </div>
  );
}

ResetRow.propTypes = { grant: PropTypes.object.isRequired, busy: PropTypes.bool, onUse: PropTypes.func };

export default function ClaudeLimitsPanel({ limits, resetCredits, usageCaps = null, usageCapState = null, onUseGrant, busy = false }) {
  const rows = Array.isArray(limits) ? limits : [];
  const session = rows.find((l) => l.kind === "session");
  const weekly = rows.find((l) => l.kind === "weekly_all");
  const scoped = rows.filter((l) => l.kind === "weekly_scoped");
  const grants = openGrants(resetCredits);
  if (!rows.length && !grants.length) return null;
  const parts = weekly ? weeklyParts(weekly, scoped) : [];

  return (
    <div className="flex flex-col">
      {session && (
        <LimitRow title="5h" label="Current session" limit={session} markerPercent={capPercentFor(usageCaps, "session")} capped={cappedText(usageCapState?.windows?.session)} />
      )}
      {weekly && (
        <LimitRow
          title="Weekly"
          label="Weekly, all models"
          limit={weekly}
          segments={weeklySegments(weekly, parts)}
          markerPercent={capPercentFor(usageCaps, "weekly")}
          capped={cappedText(usageCapState?.windows?.weekly)}
        />
      )}
      {scoped.map((limit) => {
        const name = limit.model?.name || "Model";
        const allowance = limit.shareOfWeekly?.allowance;
        return (
          <LimitRow
            key={limit.model?.id || name}
            title={`Weekly ${name}`}
            label={`${name} limit`}
            limit={limit}
            hideReset={Boolean(weekly?.resetsAt) && String(limit.resetsAt || "").slice(0, 16) === weekly.resetsAt.slice(0, 16)}
            note={typeof allowance === "number" ? `Up to ${pct(allowance)} of the weekly limit` : null}
          />
        );
      })}
      {grants.map((grant) => <ResetRow key={grant.id} grant={grant} busy={busy} onUse={onUseGrant} />)}
    </div>
  );
}

ClaudeLimitsPanel.propTypes = {
  limits: PropTypes.array,
  resetCredits: PropTypes.object,
  usageCaps: PropTypes.object,
  usageCapState: PropTypes.object,
  onUseGrant: PropTypes.func,
  busy: PropTypes.bool,
};
