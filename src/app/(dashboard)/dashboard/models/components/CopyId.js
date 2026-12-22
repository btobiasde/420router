"use client";

import { Button } from "@/shared/components/ui";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { cn } from "@/shared/utils/cn";

export default function CopyId({ id, className }) {
  const { copied, copy } = useCopyToClipboard();
  const done = copied === id;
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <button
        type="button"
        onClick={() => copy(id, id)}
        aria-label={`Copy model id ${id}`}
        title={id}
        className="min-w-0 flex-1 truncate border border-w-10 bg-well px-2 py-1 text-left font-mono text-[12px] text-foreground transition-[background-color,border-color] duration-150 ease-terminal hover:border-w-16 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
      >
        {id}
      </button>
      <Button variant="outline" size="xs" icon={done ? "check" : "content_copy"} onClick={() => copy(id, id)} aria-label={`Copy ${id}`} className="shrink-0">
        {done ? "Copied" : "Copy"}
      </Button>
      <span className="sr-only" role="status">{done ? "Copied" : ""}</span>
    </div>
  );
}
