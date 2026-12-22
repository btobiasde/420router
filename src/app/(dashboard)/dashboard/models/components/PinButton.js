"use client";

import { Button } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";

export default function PinButton({ entry, onTogglePin, disabled }) {
  const label = entry.pinned ? `Unpin ${entry.id}` : `Pin ${entry.id}`;
  return (
    <Button
      variant="ghost"
      size="icon"
      icon="keep"
      onClick={() => onTogglePin(entry)}
      disabled={disabled}
      aria-label={label}
      aria-pressed={entry.pinned}
      title={label}
      className={cn("shrink-0", entry.pinned ? "bg-w-10 text-highlight" : "text-muted")}
    />
  );
}
