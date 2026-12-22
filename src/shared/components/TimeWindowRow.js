"use client";

import { useId } from "react";
import PropTypes from "prop-types";
import Button from "./Button";
import Input from "./Input";
import { cn } from "@/shared/utils/cn";
import { getLocalTimezone } from "@/shared/services/quotaPingSchedule";
import { DAY_LABELS, END_OF_DAY } from "@/shared/services/accountSchedule";

export function timezoneOptions(current) {
  const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return [...new Set([current, getLocalTimezone(), "UTC", ...list])].map((value) => ({ value, label: value.replaceAll("_", " ") }));
}

export default function TimeWindowRow({ value, index, onChange, onRemove, removable }) {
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

TimeWindowRow.propTypes = {
  value: PropTypes.object.isRequired,
  index: PropTypes.number.isRequired,
  onChange: PropTypes.func.isRequired,
  onRemove: PropTypes.func.isRequired,
  removable: PropTypes.bool,
};
