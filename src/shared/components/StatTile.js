"use client";

import { cn } from "@/shared/utils/cn";
import Crosshairs from "./Crosshairs";

export default function StatTile({
  label,
  value,
  subtitle,
  active = false,
  icon,
  crosshairs = false,
  crosshairCorners,
  className,
  children,
}) {
  const labelText =
    typeof label === "string" && label && !label.startsWith("//") ? (
      <>
        <span className="shrink-0 font-normal" aria-hidden="true"><span className="tracking-[-2px] opacity-35">/</span>/</span>{label}
      </>
    ) : (
      label
    );

  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-col overflow-hidden border border-w-10 bg-background px-5 pb-5 pt-[18px] hover:bg-w-2",
        className
      )}
    >
      {crosshairs && <Crosshairs corners={crosshairCorners} />}
      {active && (
        <span aria-hidden="true" className="absolute inset-x-0 -top-px h-0.5 bg-foreground" />
      )}
      {label && (
        <span className="flex items-center gap-1 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
          {icon && <span className="material-symbols-outlined text-[14px] text-icon">{icon}</span>}
          {labelText}
        </span>
      )}
      {value !== undefined && (
        <span className="block min-w-0 truncate font-mono text-[26px] font-normal leading-8 tracking-[0.02em] text-w-80 tabular-nums" title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}>{value}</span>
      )}
      {subtitle && <span className="block min-w-0 truncate text-[13px] text-w-70">{subtitle}</span>}
      {children}
    </div>
  );
}
