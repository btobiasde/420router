"use client";

import { cn } from "@/shared/utils/cn";
import Button from "./Button";

export default function EmptyState({
  title,
  description,
  icon = "inbox",
  action,
  actionLabel,
  onAction,
  className,
  children,
}) {
  return (
    <div className={cn("ui-empty flex flex-col items-center justify-center gap-3 px-6 py-10 text-center", className)}>
      <div className="flex size-10 items-center justify-center border border-w-10 bg-surface font-mono text-[12px] text-label">
        <span className="material-symbols-outlined text-[18px] text-icon">{icon}</span>
      </div>
      {title && <p className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{title}</p>}
      {description && <p className="max-w-sm text-[13px] text-muted">{description}</p>}
      {children}
      {action || (actionLabel && onAction ? (
        <Button variant="primary" size="sm" onClick={onAction}>{actionLabel}</Button>
      ) : null)}
    </div>
  );
}
