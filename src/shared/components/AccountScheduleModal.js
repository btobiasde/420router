"use client";

import { useEffect, useId, useState } from "react";
import PropTypes from "prop-types";
import Badge from "./Badge";
import Button from "./Button";
import Input from "./Input";
import { Skeleton } from "./Loading";
import Modal from "./Modal";
import SegmentedControl from "./SegmentedControl";
import Select from "./Select";
import Toggle from "./Toggle";
import { cn } from "@/shared/utils/cn";
import { getLocalTimezone } from "@/shared/services/quotaPingSchedule";
import {
  DAY_LABELS, DEFAULT_OWNER_PERCENT, END_OF_DAY, MAX_OWNER_PERCENT, MAX_WINDOWS, MIN_OWNER_PERCENT,
  formatScheduleTime, ownerReserve, validateUsageSchedule, weekSegments,
} from "@/shared/services/accountSchedule";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MINUTES = 24 * 60;
const FULL_DAY = { start: "00:00", end: END_OF_DAY };
const PRESETS = [
  { label: "Fri - Sun", windows: [{ days: [5, 6, 7], ...FULL_DAY }] },
  { label: "Weekend", windows: [{ days: [6, 7], ...FULL_DAY }] },
  { label: "Weeknights and weekend", windows: [{ days: [1, 2, 3, 4, 5], start: "19:00", end: "07:00" }, { days: [6, 7], ...FULL_DAY }] },
];
const EXCEPTION_MODES = [
  { value: "none", label: "None" },
  { value: "allow", label: "Allow now" },
  { value: "block", label: "Pause now" },
];
const EXCEPTION_HOURS = [
  { value: "1", label: "For 1 hour" },
  { value: "4", label: "For 4 hours" },
  { value: "24", label: "For 24 hours" },
  { value: "168", label: "For 7 days" },
];
const KEEP_END = "keep";

function toForm(schedule) {
  const running = schedule?.exception && Date.parse(schedule.exception.until) > Date.now() ? schedule.exception : null;
  return {
    enabled: schedule ? schedule.enabled : true,
    timezone: schedule?.timezone || getLocalTimezone(),
    windows: schedule?.windows?.length ? schedule.windows : PRESETS[0].windows,
    freshSession: schedule?.freshSession === true,
    reserveEnabled: schedule?.reserve?.enabled === true,
    percent: String(schedule?.reserve?.percent ?? DEFAULT_OWNER_PERCENT),
    exceptionMode: running?.mode || "none",
    exceptionHours: running ? KEEP_END : "4",
    exceptionUntil: running?.until || null,
  };
}

function toPayload(form, nowMs) {
  const until = form.exceptionHours === KEEP_END ? form.exceptionUntil : new Date(nowMs + Number(form.exceptionHours) * HOUR_MS).toISOString();
  return {
    enabled: form.enabled,
    timezone: form.timezone,
    windows: form.windows,
    freshSession: form.freshSession,
    reserve: { enabled: form.reserveEnabled, percent: form.percent.trim() ? Number(form.percent) : NaN },
    exception: form.exceptionMode === "none" ? null : { mode: form.exceptionMode, until },
  };
}

function timezones(current) {
  const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return [...new Set([current, getLocalTimezone(), "UTC", ...list])].map((value) => ({ value, label: value.replaceAll("_", " ") }));
}

function SectionLabel({ children }) {
  return <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{children}</h3>;
}

SectionLabel.propTypes = { children: PropTypes.node };

function WeekPreview({ windows }) {
  return (
    <div className="border border-w-10 bg-well p-3" role="img" aria-label="Weekly preview of the allowed hours">
      <div className="flex flex-col gap-1">
        {weekSegments(windows).map((segments, index) => (
          <div key={DAY_LABELS[index]} className="flex items-center gap-2">
            <span className="w-8 shrink-0 font-mono text-[11px] text-w-70">{DAY_LABELS[index]}</span>
            <span className="relative h-3 flex-1 bg-w-5">
              {segments.map(([start, end]) => (
                <span
                  key={`${start}-${end}`}
                  className="absolute inset-y-0 bg-highlight"
                  style={{ left: `${(start / DAY_MINUTES) * 100}%`, width: `${((end - start) / DAY_MINUTES) * 100}%` }}
                />
              ))}
            </span>
          </div>
        ))}
        <div className="flex justify-between pl-10 font-mono text-[11px] text-muted" aria-hidden="true">
          {["00", "06", "12", "18", "24"].map((hour) => <span key={hour}>{hour}</span>)}
        </div>
      </div>
    </div>
  );
}

WeekPreview.propTypes = { windows: PropTypes.array.isRequired };

function WindowRow({ value, index, onChange, onRemove, removable }) {
  const id = useId();
  const untilMidnight = value.end === END_OF_DAY;
  const toggleDay = (day) => onChange({
    ...value,
    days: value.days.includes(day) ? value.days.filter((d) => d !== day) : [...value.days, day].sort((a, b) => a - b),
  });
  return (
    <div className="flex flex-col gap-3 border border-w-10 p-3" role="group" aria-label={`Time window ${index + 1}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {DAY_LABELS.map((label, i) => {
            const active = value.days.includes(i + 1);
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                onClick={() => toggleDay(i + 1)}
                className={cn(
                  "h-7 min-w-10 border px-2 text-xs font-medium transition-ui focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70",
                  active ? "border-highlight-border bg-highlight-soft text-highlight" : "border-w-10 text-w-70 hover:border-w-16 hover:text-foreground"
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        {removable && <Button variant="ghost" size="sm" icon="close" onClick={onRemove} aria-label={`Remove time window ${index + 1}`} />}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Input id={`${id}-start`} label="From" type="time" value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} className="w-28" />
        <Input
          id={`${id}-end`}
          label="Until"
          type="time"
          value={untilMidnight ? "00:00" : value.end}
          onChange={(e) => onChange({ ...value, end: e.target.value === "00:00" ? END_OF_DAY : e.target.value })}
          className="w-28"
        />
        {!untilMidnight && value.end < value.start && <span className="pb-2 text-[12px] text-w-70">ends the next day</span>}
      </div>
    </div>
  );
}

WindowRow.propTypes = {
  value: PropTypes.object.isRequired,
  index: PropTypes.number.isRequired,
  onChange: PropTypes.func.isRequired,
  onRemove: PropTypes.func.isRequired,
  removable: PropTypes.bool,
};

function ReservePreview({ checked, weekly, nowMs }) {
  if (!weekly?.resetsAt) {
    return <p className="text-[12px] text-warning">The weekly usage could not be read. Until it is known, the router leaves the account alone.</p>;
  }
  const { timezone, reserve } = checked;
  const resetsAtMs = Date.parse(weekly.resetsAt);
  const keep = ownerReserve(checked, resetsAtMs, nowMs);
  const limit = Math.max(0, Math.round(100 - keep));
  return (
    <dl className="grid gap-x-4 gap-y-1 border border-w-10 bg-well p-3 text-[12px] sm:grid-cols-[auto_1fr]">
      <dt className="text-w-70">Weekly reset</dt>
      <dd className="text-foreground">{formatScheduleTime(resetsAtMs, timezone, nowMs)}, {Math.round(weekly.usedPercent)}% used so far</dd>
      <dt className="text-w-70">Kept right now</dt>
      <dd className="text-foreground">
        {keep === 0
          ? "0%, the limit resets before the owner is back"
          : `${Math.round(keep)}% of the ${reserve.percent}%, for the owner's time until the reset`}
      </dd>
      <dt className="text-w-70">Router stops at</dt>
      <dd className="text-foreground">{limit}% weekly usage</dd>
    </dl>
  );
}

ReservePreview.propTypes = { checked: PropTypes.object.isRequired, weekly: PropTypes.object, nowMs: PropTypes.number.isRequired };

export default function AccountScheduleModal({ isOpen, onClose, onSaved, connection }) {
  const id = useId();
  const [form, setForm] = useState(() => toForm(connection.usageSchedule));
  const [info, setInfo] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [nowMs] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/providers/${connection.id}/schedule`, { cache: "no-store" })
      .then((res) => res.json())
      .then((json) => {
        if (cancelled) return;
        if (json?.success) setInfo(json.data);
        else setLoadFailed(true);
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [connection.id, attempt]);

  const update = (patch) => { setError(""); setForm((prev) => ({ ...prev, ...patch })); };
  const setWindow = (index, value) => update({ windows: form.windows.map((w, i) => (i === index ? value : w)) });
  const checked = validateUsageSchedule(toPayload(form, nowMs));
  const state = info?.connection?.scheduleState;
  const accountName = connection.name || connection.email || "this account";

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/providers/${connection.id}/schedule`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toPayload(form, Date.now())),
      });
      const json = await res.json().catch(() => null);
      if (!json?.success) {
        setError(json?.message || "Failed to save usage hours");
        return;
      }
      onSaved?.(json.data.connection);
      onClose();
    } catch {
      setError("Failed to save usage hours");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={saving ? () => {} : onClose}
      title="Usage hours"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={!checked.ok} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Toggle checked={form.enabled} onChange={(enabled) => update({ enabled })} label="Limit when the router may use this account" />
            {state && <Badge dot variant={state.open ? "highlight" : "neutral"}>{state.label}</Badge>}
          </div>
          <p className="text-[13px] text-w-70">
            Outside these hours the router skips {accountName} and uses the next account or combo model. Running answers are finished.
          </p>
        </div>

        {form.enabled && (
          <>
            <div className="flex flex-col gap-3">
              <SectionLabel>Allowed hours</SectionLabel>
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((preset) => (
                  <Button key={preset.label} variant="secondary" size="xs" onClick={() => update({ windows: preset.windows })}>{preset.label}</Button>
                ))}
              </div>
              {form.windows.map((value, index) => (
                <WindowRow
                  key={index}
                  value={value}
                  index={index}
                  onChange={(next) => setWindow(index, next)}
                  onRemove={() => update({ windows: form.windows.filter((_, i) => i !== index) })}
                  removable={form.windows.length > 1}
                />
              ))}
              {form.windows.length < MAX_WINDOWS && (
                <Button variant="ghost" size="sm" icon="add" className="self-start" onClick={() => update({ windows: [...form.windows, { days: [], ...FULL_DAY }] })}>
                  Add time window
                </Button>
              )}
              <WeekPreview windows={form.windows} />
              <div className="flex flex-col gap-1">
                <span id={`${id}-tz`} className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Time zone</span>
                <Select aria-labelledby={`${id}-tz`} aria-label="Time zone" value={form.timezone} onChange={(e) => update({ timezone: e.target.value })} options={timezones(form.timezone)} />
              </div>
            </div>

            <div className="flex flex-col gap-4 border-t border-w-8 pt-5">
              <SectionLabel>For the owner of the account</SectionLabel>
              <Toggle
                checked={form.freshSession}
                onChange={(freshSession) => update({ freshSession })}
                label="Hand over with a fresh 5-hour session"
                description="Stops 5 hours before the end of each window, so no session started by the router is still running."
              />
              {!info && !loadFailed && <Skeleton className="h-10 w-full" />}
              {loadFailed && (
                <div className="flex items-center justify-between gap-3 border border-w-10 p-3 text-[12px] text-w-70" role="alert">
                  The weekly usage could not be loaded.
                  <Button variant="secondary" size="xs" onClick={() => { setLoadFailed(false); setAttempt((n) => n + 1); }}>Retry</Button>
                </div>
              )}
              {info && !info.reserveSupported && !form.reserveEnabled && (
                <p className="text-[12px] text-w-70">This provider reports no weekly limit, so no share can be kept for the owner.</p>
              )}
              {(info?.reserveSupported || form.reserveEnabled) && (
                <>
                  <Toggle
                    checked={form.reserveEnabled}
                    onChange={(reserveEnabled) => update({ reserveEnabled })}
                    label="Keep a share of the weekly limit"
                    description="The router leaves enough for the owner until the weekly reset. If the reset comes first, it may use everything."
                  />
                  {form.reserveEnabled && (
                    <Input
                      id={`${id}-percent`}
                      label="The owner needs per week (%)"
                      type="number"
                      min={MIN_OWNER_PERCENT}
                      max={MAX_OWNER_PERCENT}
                      value={form.percent}
                      onChange={(e) => update({ percent: e.target.value })}
                      className="max-w-60"
                    />
                  )}
                  {form.reserveEnabled && info && checked.ok && <ReservePreview checked={checked.value} weekly={info.weekly} nowMs={nowMs} />}
                </>
              )}
            </div>

            <div className="flex flex-col gap-3 border-t border-w-8 pt-5">
              <SectionLabel>Temporary exception</SectionLabel>
              <div className="flex flex-wrap items-center gap-3">
                <SegmentedControl
                  options={EXCEPTION_MODES}
                  value={form.exceptionMode}
                  onChange={(exceptionMode) => update({ exceptionMode, ...(form.exceptionHours === KEEP_END ? { exceptionHours: "4" } : {}) })}
                />
                {form.exceptionMode !== "none" && (
                  <div className="w-52">
                    <Select
                      aria-label="Length of the exception"
                      value={form.exceptionHours}
                      onChange={(e) => update({ exceptionHours: e.target.value })}
                      options={[
                        ...(form.exceptionHours === KEEP_END ? [{ value: KEEP_END, label: `Until ${formatScheduleTime(Date.parse(form.exceptionUntil), form.timezone, nowMs)}` }] : []),
                        ...EXCEPTION_HOURS,
                      ]}
                    />
                  </div>
                )}
              </div>
              {form.exceptionMode === "allow" && <p className="text-[12px] text-w-70">Ignores the hours and the owner&apos;s share until it ends.</p>}
            </div>
          </>
        )}

        {(error || !checked.ok) && <p role="alert" className="text-[12px] text-danger">{error || checked.message}</p>}
      </div>
    </Modal>
  );
}

AccountScheduleModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onSaved: PropTypes.func,
  connection: PropTypes.object.isRequired,
};
