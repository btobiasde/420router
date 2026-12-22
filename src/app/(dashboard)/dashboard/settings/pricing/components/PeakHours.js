"use client";

import { useEffect, useId, useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Card, EmptyState, Input, Select, Toggle } from "@/shared/components/ui";
import TimeWindowRow, { timezoneOptions } from "@/shared/components/TimeWindowRow";
import { DAY_LABELS, formatScheduleTime } from "@/shared/services/accountSchedule";
import { getLocalTimezone } from "@/shared/services/quotaPingSchedule";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import {
  DEEPSEEK_SCHEDULE, MAX_PEAK_WINDOWS, PLAN_PEAK_HOURS, applyPeak, nextChange, validatePeak, windowsInZone,
} from "open-sse/providers/peakPricing.js";

export const RATE_FIELDS = ["input", "output", "cached", "reasoning", "cache_creation"];
const TICK_MS = 15 * 1000;
const NEW_WINDOW = { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };

export const rateLabel = (field) => (field === "cache_creation" ? "Cache write" : field.charAt(0).toUpperCase() + field.slice(1));

export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function peakStatus(peak, now) {
  const state = nextChange(peak, now);
  const zone = getLocalTimezone();
  const label = state.peak ? "Peak" : "Off-peak";
  const until = state.until === null ? null : formatScheduleTime(state.until, zone, now);
  return { peak: state.peak, label, until, text: until ? `${label} until ${until}` : `${label} at all times` };
}

export function PeakBadge({ peak, now }) {
  const status = peakStatus(peak, now);
  return (
    <span className="inline-flex shrink-0" title={status.text}>
      <Badge variant={status.peak ? "warning" : "success"} size="sm">{status.label}</Badge>
      <span className="sr-only">{status.text}</span>
    </span>
  );
}

PeakBadge.propTypes = { peak: PropTypes.object.isRequired, now: PropTypes.number.isRequired };

export function peakForm(rates, value) {
  const peak = rates?.peak;
  const peakRates = peak ? applyPeak(rates) : rates;
  return {
    peakOn: Boolean(peak),
    timezone: peak?.timezone || "UTC",
    windows: peak?.windows?.length ? peak.windows : [NEW_WINDOW],
    holidays: peak?.holidays === "CN",
    peakValues: Object.fromEntries(RATE_FIELDS.map((field) => [field, String(value(peakRates, field))])),
  };
}

export function parseRates(values) {
  const parsed = {};
  for (const field of RATE_FIELDS) {
    const raw = String(values[field] ?? "").trim();
    const num = raw === "" ? NaN : Number(raw);
    if (!Number.isFinite(num) || num < 0) return null;
    parsed[field] = num;
  }
  return parsed;
}

export function checkPeak(form) {
  if (!form.peakOn) return { ok: true, value: null };
  const rates = parseRates(form.peakValues);
  if (!rates) return { ok: false, message: "Enter a non-negative number for every peak rate." };
  return validatePeak({ timezone: form.timezone, windows: form.windows, holidays: form.holidays ? "CN" : null, rates });
}

export function PeakEditor({ form, onChange, disabled, now }) {
  const id = useId();
  const checked = checkPeak(form);
  const setWindow = (index, value) => onChange({ windows: form.windows.map((w, i) => (i === index ? value : w)) });
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={disabled}>
      <legend className="sr-only">Peak hours</legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Peak time windows</span>
        <Button
          type="button"
          variant="secondary"
          size="xs"
          onClick={() => onChange({ timezone: DEEPSEEK_SCHEDULE.timezone, windows: DEEPSEEK_SCHEDULE.windows, holidays: true })}
        >
          Use DeepSeek hours
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Time zone</span>
        <Select aria-label="Time zone" value={form.timezone} onChange={(e) => onChange({ timezone: e.target.value })} options={timezoneOptions(form.timezone)} />
      </div>
      {form.windows.map((value, index) => (
        <TimeWindowRow
          key={index}
          value={value}
          index={index}
          onChange={(next) => setWindow(index, next)}
          onRemove={() => onChange({ windows: form.windows.filter((_, i) => i !== index) })}
          removable={form.windows.length > 1}
        />
      ))}
      {form.windows.length < MAX_PEAK_WINDOWS && (
        <Button type="button" variant="ghost" size="sm" icon="add" className="self-start" onClick={() => onChange({ windows: [...form.windows, NEW_WINDOW] })}>
          Add time window
        </Button>
      )}
      <label htmlFor={`${id}-holidays`} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
        <input
          id={`${id}-holidays`}
          type="checkbox"
          checked={form.holidays}
          onChange={(e) => onChange({ holidays: e.target.checked })}
          className="size-3.5 shrink-0 cursor-pointer accent-primary"
        />
        Chinese public holidays are off-peak
      </label>
      {checked.ok
        ? <p className="text-[12px] text-w-70" role="status">{peakStatus(checked.value, now).text} (your time).</p>
        : <p className="text-[12px] text-danger" role="alert">{checked.message}</p>}
    </fieldset>
  );
}

PeakEditor.propTypes = {
  form: PropTypes.object.isRequired,
  onChange: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
  now: PropTypes.number.isRequired,
};

export function PeakRates({ values, peakValues, onBase, onPeak, disabled }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
      <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Rate</span>
      <span className="text-right font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Off-peak</span>
      <span className="text-right font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Peak</span>
      {RATE_FIELDS.map((field) => (
        <div key={field} className="contents">
          <span className="text-[12px] text-w-70">{rateLabel(field)}</span>
          {[["Off-peak", values, onBase], ["Peak", peakValues, onPeak]].map(([tier, source, set]) => (
            <Input
              key={tier}
              type="number"
              min="0"
              step="0.0001"
              aria-label={`${tier} ${rateLabel(field).toLowerCase()} rate`}
              value={source[field]}
              onChange={(e) => set(field, e.target.value)}
              disabled={disabled}
              inputClassName="font-mono text-right"
            />
          ))}
        </div>
      ))}
    </div>
  );
}

PeakRates.propTypes = {
  values: PropTypes.object.isRequired,
  peakValues: PropTypes.object.isRequired,
  onBase: PropTypes.func.isRequired,
  onPeak: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};

export function PeakToggle({ checked, onChange }) {
  return <Toggle checked={checked} onChange={onChange} label="Peak hours" description="Charge different rates at certain times of day." />;
}

PeakToggle.propTypes = { checked: PropTypes.bool.isRequired, onChange: PropTypes.func.isRequired };

function dayText(days) {
  if (days.length === DAY_LABELS.length) return "Daily";
  const runs = [];
  for (const day of days) {
    const run = runs[runs.length - 1];
    if (run && run[1] === day - 1) run[1] = day;
    else runs.push([day, day]);
  }
  return runs.map(([a, b]) => (a === b ? DAY_LABELS[a - 1] : `${DAY_LABELS[a - 1]}-${DAY_LABELS[b - 1]}`)).join(", ");
}

function hoursText(schedule, now) {
  const byDays = new Map();
  for (const w of windowsInZone(schedule, getLocalTimezone(), now)) {
    const days = dayText(w.days);
    byDays.set(days, [...(byDays.get(days) || []), w.start === w.end ? "all day" : `${w.start}-${w.end}`]);
  }
  return [...byDays].map(([days, ranges]) => `${days} ${ranges.join(", ")}`).join("; ");
}

function providerName(id, names) {
  return names.get(id) && names.get(id) !== id ? names.get(id) : AI_PROVIDERS[id]?.name || id;
}

function priceEntries(rows, names) {
  const entries = new Map();
  for (const row of rows) {
    const peak = row.rates?.peak;
    if (!peak) continue;
    const key = `${row.provider}|${JSON.stringify([peak.timezone, peak.windows, peak.holidays])}`;
    if (!entries.has(key)) {
      entries.set(key, { key, name: providerName(row.provider, names), schedule: peak, models: [], offPeakNote: "off-peak rates", peakNote: "peak rates" });
    }
    entries.get(key).models.push(row.model);
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const PLAN_ENTRIES = [...new Set(Object.values(PLAN_PEAK_HOURS))].map((plan) => ({
  key: plan.name, name: plan.name, schedule: plan, peakNote: plan.peakNote, offPeakNote: plan.offPeakNote, plan: true,
}));

export function PeakHoursCard({ rows, names, now }) {
  const prices = priceEntries(rows, names);
  return (
    <Card title="Peak hours" subtitle={`Your local time, ${getLocalTimezone().replaceAll("_", " ")}`} padding="none">
      {prices.length === 0 && (
        <EmptyState icon="schedule" title="No time-based prices" description="Turn on Peak hours in the rates of a model to charge by time of day." />
      )}
      <ul className="divide-y divide-w-8">
        {[...prices, ...PLAN_ENTRIES].map((entry) => {
          const status = peakStatus(entry.schedule, now);
          return (
            <li key={entry.key} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-start md:justify-between md:gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-foreground">{entry.name}</span>
                  <Badge variant="neutral" size="sm">{entry.plan ? "Plan quota" : "Price"}</Badge>
                </div>
                <span className="text-[12px] text-w-70">
                  Peak {hoursText(entry.schedule, now)}{entry.schedule.holidays === "CN" ? ", except Chinese public holidays" : ""}
                </span>
                {entry.models && <span className="break-all font-mono text-[11px] text-muted">{entry.models.join(", ")}</span>}
                {entry.plan && <span className="text-[11px] text-muted">Peak: {entry.peakNote}. Off-peak: {entry.offPeakNote}. No effect on dollar cost.</span>}
              </div>
              <div className="flex shrink-0 items-center gap-2 md:flex-col md:items-end md:gap-1">
                <Badge variant={status.peak ? "warning" : "success"} size="sm">{status.label}</Badge>
                <span className="text-[12px] text-w-70">{status.until ? `Changes ${status.until}` : "No change"}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

PeakHoursCard.propTypes = {
  rows: PropTypes.array.isRequired,
  names: PropTypes.instanceOf(Map).isRequired,
  now: PropTypes.number.isRequired,
};
