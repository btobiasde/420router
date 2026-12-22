"use client";

import { Card } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { formatTime } from "@/shared/utils/format";
import { EVENT_STYLE, PROVIDER_LABEL, dayLabel, eventFacts } from "./eventHelpers";

export function EventRow({ event, showDay = false }) {
  const style = EVENT_STYLE[event.type] || { icon: "history", tone: "text-icon" };
  const facts = eventFacts(event);
  return (
    <li className="flex min-w-0 gap-3 px-4 py-2.5">
      <span aria-hidden="true" className={cn("material-symbols-outlined mt-0.5 shrink-0 text-[16px]", style.tone)}>{style.icon}</span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px] font-medium text-foreground">{event.title}</p>
        <p className="truncate font-mono text-[11px] text-w-70">{PROVIDER_LABEL[event.provider] || event.provider} - {event.accountName}</p>
        {facts.length > 0 && <p className="break-words text-[12px] text-muted">{facts.join(" - ")}</p>}
      </div>
      <time dateTime={event.timestamp} className="shrink-0 text-right font-mono text-[12px] text-w-70">
        {showDay && <span className="block">{dayLabel(event.timestamp)}</span>}
        {formatTime(event.timestamp)}
      </time>
    </li>
  );
}

export default function EventList({ items }) {
  const days = [];
  for (const event of items) {
    const label = dayLabel(event.timestamp);
    if (days.at(-1)?.label !== label) days.push({ label, events: [] });
    days.at(-1).events.push(event);
  }
  return (
    <div className="flex flex-col gap-4">
      {days.map((day) => (
        <Card key={day.label} title={day.label} padding="none" className="min-w-0">
          <ul className="flex flex-col divide-y divide-w-5">
            {day.events.map((event) => <EventRow key={event.id} event={event} />)}
          </ul>
        </Card>
      ))}
    </div>
  );
}
