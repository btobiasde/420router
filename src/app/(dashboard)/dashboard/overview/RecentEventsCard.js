"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/shared/components/ui";
import { fetchJson } from "@/shared/services/clientFetchCache";
import { EventRow } from "../events/EventList";

export default function RecentEventsCard() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    let active = true;
    fetchJson("/api/events?pageSize=5", { ttl: 0 })
      .then((response) => {
        if (active && response?.success) setItems(response.data.items || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!items.length) return null;

  return (
    <Card
      title="Recent events"
      padding="none"
      className="min-w-0"
      action={(
        <Link
          href="/dashboard/events"
          className="inline-flex items-center gap-1 text-[12px] font-medium text-w-90 transition-[background-color,color] duration-150 ease-terminal hover:text-foreground"
        >
          Open events
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">arrow_forward</span>
        </Link>
      )}
    >
      <ul className="flex flex-col divide-y divide-w-5">
        {items.map((event) => <EventRow key={event.id} event={event} showDay />)}
      </ul>
    </Card>
  );
}
