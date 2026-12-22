"use client";

import PropTypes from "prop-types";
import { formatResetTime } from "./utils";
import { grantState, clearsLabel, isGrantUsable } from "./claudeResets";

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

function RowHead({ title, right, binding, percent = 0 }) {
  const full = percent >= 90;
  return (
    <div className="flex items-baseline justify-between gap-3 text-[12px]">
      <span className="flex min-w-0 items-center gap-1.5 font-medium text-w-90">
        <span className="truncate">{title}</span>
        {binding && (
          <span
            className={`shrink-0 px-1 py-px font-mono text-[10px] uppercase tracking-[0.02em] ${
              full ? "bg-danger-soft text-danger" : "bg-w-10 text-muted"
            }`}
            title="The window that applies to the next request"
          >
            {full ? "limit reached" : "current"}
          </span>
        )}
      </span>
      <span className="shrink-0 font-mono text-[12px] tabular-nums text-w-90">{right}</span>
    </div>
  );
}

RowHead.propTypes = { title: PropTypes.string.isRequired, right: PropTypes.node, binding: PropTypes.bool, percent: PropTypes.number };

function SessionRow({ limit, capPercent = null, capped = null }) {
  const reset = resetText(limit.resetsAt);
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <RowHead title="Current session" right={`${pct(limit.percent)} used`} binding={limit.binding} percent={limit.percent} />
      <Bar label="Current session" value={limit.percent} severity={limit.severity} markerPercent={capPercent} />
      {capped && <span className="text-[11px] font-medium text-danger">{capped}</span>}
      {reset && <span className="font-mono text-[11px] text-muted">{reset}</span>}
    </div>
  );
}

SessionRow.propTypes = { limit: PropTypes.object.isRequired, capPercent: PropTypes.number, capped: PropTypes.string };

function WeeklyRow({ weekly, scoped, capPercent = null, capped = null }) {
  const total = weekly.percent;
  const parts = scoped
    .filter((s) => typeof s.shareOfWeekly?.used === "number")
    .map((s) => ({ name: s.model?.name || "Model", used: Math.min(s.shareOfWeekly.used, total) }));
  const partsSum = parts.reduce((n, p) => n + p.used, 0);
  const rest = Math.max(0, total - partsSum);
  const segments = parts.length
    ? [
        ...parts.map((p, i) => ({ key: p.name, value: p.used, className: i === 0 ? "h-full bg-highlight" : "h-full bg-w-40", title: `${p.name}: ${pct(p.used)} of weekly` })),
        { key: "__rest", value: rest, className: "h-full bg-w-20", title: `Other models: ${pct(rest)} of weekly` },
      ]
    : null;
  const reset = resetText(weekly.resetsAt);

  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <RowHead
        title="All models"
        right={<span className={total >= 90 ? "text-danger" : total >= 70 ? "text-warning" : ""}>{pct(total)} used</span>}
        binding={weekly.binding}
        percent={total}
      />
      <Bar label="Weekly, all models" value={total} segments={segments} severity={weekly.severity} markerPercent={capPercent} />
      {capped && <span className="text-[11px] font-medium text-danger">{capped}</span>}
      {parts.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
          {parts.map((p, i) => (
            <span key={p.name} className="inline-flex items-center gap-1">
              <span className={`size-2 ${i === 0 ? "bg-highlight" : "bg-w-40"}`} aria-hidden="true" />
              <span className="text-w-90">{p.name}</span> {pct(p.used)}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span className="size-2 bg-w-20" aria-hidden="true" />
            Other models {pct(rest)}
          </span>
        </div>
      )}
      {reset && <span className="font-mono text-[11px] text-muted">{reset}</span>}
    </div>
  );
}

WeeklyRow.propTypes = { weekly: PropTypes.object.isRequired, scoped: PropTypes.array.isRequired, capPercent: PropTypes.number, capped: PropTypes.string };

function ScopedRow({ limit, weeklyResetsAt }) {
  const name = limit.model?.name || "Model";
  const allowance = limit.shareOfWeekly?.allowance;
  const reset = limit.resetsAt && limit.resetsAt.slice(0, 16) !== String(weeklyResetsAt || "").slice(0, 16) ? resetText(limit.resetsAt) : null;
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <RowHead title={`${name} limit`} right={`${pct(limit.percent)} used`} binding={limit.binding} percent={limit.percent} />
      <Bar label={`${name} limit`} value={limit.percent} severity={limit.severity} />
      <span className="text-[11px] text-muted">
        {typeof allowance === "number"
          ? `${name} may use up to ${pct(allowance)} of the weekly limit${typeof limit.shareOfWeekly?.used === "number" ? `, ${pct(limit.shareOfWeekly.used)} used so far` : ""}`
          : `Separate weekly cap for ${name}`}
        {reset ? ` · ${reset}` : ""}
      </span>
    </div>
  );
}

ScopedRow.propTypes = { limit: PropTypes.object.isRequired, weeklyResetsAt: PropTypes.string };

export default function ClaudeLimitsPanel({ limits, resetCredits, weeklyBreakdown, usageCaps = null, usageCapState = null, onUseGrant, busy = false }) {
  const rows = Array.isArray(limits) ? limits : [];
  const session = rows.find((l) => l.kind === "session");
  const weekly = rows.find((l) => l.kind === "weekly_all");
  const scoped = rows.filter((l) => l.kind === "weekly_scoped");
  const grants = Array.isArray(resetCredits?.grants) ? resetCredits.grants : [];
  const sources = (weeklyBreakdown?.rows || []).filter((r) => r.percentOfLimit > 0);
  if (!rows.length && !grants.length) return null;

  return (
    <div className="flex flex-col gap-4 px-3 py-3">
      {session && (
        <section className="flex flex-col gap-2" aria-label="Session">
          <span className="ui-kicker">Session</span>
          <SessionRow
            limit={session}
            capPercent={capPercentFor(usageCaps, "session")}
            capped={cappedText(usageCapState?.windows?.session)}
          />
        </section>
      )}

      {(weekly || scoped.length > 0) && (
        <section className="flex flex-col gap-2.5" aria-label="Weekly limits">
          <span className="ui-kicker">Weekly limits</span>
          {weekly && (
            <WeeklyRow
              weekly={weekly}
              scoped={scoped}
              capPercent={capPercentFor(usageCaps, "weekly")}
              capped={cappedText(usageCapState?.windows?.weekly)}
            />
          )}
          {scoped.map((s) => (
            <ScopedRow key={s.model?.id || s.model?.name || "scoped"} limit={s} weeklyResetsAt={weekly?.resetsAt} />
          ))}
          {sources.length > 1 && (
            <span className="text-[11px] text-muted">
              Weekly usage by surface: {sources.map((s) => `${s.name} ${pct(s.percentOfLimit)}`).join(" · ")}
            </span>
          )}
        </section>
      )}

      {grants.length > 0 && (
        <section className="flex flex-col gap-1.5 border-t border-w-8 pt-3" aria-label="Limit resets">
          <div className="flex items-baseline justify-between gap-2">
            <span className="ui-kicker">Limit resets</span>
            <span className="font-mono text-[11px] tabular-nums text-muted">{resetCredits.availableCount ?? 0} available</span>
          </div>
          <ul className="flex flex-col">
            {grants.map((g) => {
              const st = grantState(g);
              const until = g.endsAt ? new Date(g.endsAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : null;
              const meta = [clearsLabel(g.clears) && `Refills ${clearsLabel(g.clears)}`, until && `use by ${until}`].filter(Boolean).join(" · ");
              const usable = isGrantUsable(g);
              return (
                <li key={g.id} className="flex min-w-0 items-start justify-between gap-3 border-b border-w-5 py-2 last:border-0">
                  <div className="flex min-w-0 flex-col">
                    <span className="text-[12px] leading-snug text-w-90">{g.label || g.id}</span>
                    {meta && <span className="text-[11px] leading-snug text-muted">{meta}</span>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="flex flex-col items-end">
                      <span className="font-mono text-[12px] tabular-nums text-w-90">{g.resetsLeft} / {g.resetsTotal}</span>
                      <span className={`text-[11px] ${st.tone}`}>{st.label}</span>
                    </div>
                    {onUseGrant && usable && (
                      <button
                        type="button"
                        onClick={() => onUseGrant(g)}
                        disabled={busy}
                        className="h-7 border border-w-10 bg-surface-2 px-2 text-[11px] font-medium text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={`Use reset: ${g.label || g.id}`}
                      >
                        Use
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

ClaudeLimitsPanel.propTypes = {
  limits: PropTypes.array,
  resetCredits: PropTypes.object,
  weeklyBreakdown: PropTypes.object,
  usageCaps: PropTypes.object,
  usageCapState: PropTypes.object,
  onUseGrant: PropTypes.func,
  busy: PropTypes.bool,
};
