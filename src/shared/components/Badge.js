"use client";

import { cn } from "@/shared/utils/cn";

const variants = {
  default: "bg-w-5 text-w-70 border-w-10",
  neutral: "bg-w-5 text-w-70 border-w-10",
  primary: "bg-highlight-soft text-highlight border-highlight/25",
  highlight: "bg-highlight-soft text-highlight border-highlight/25",
  success: "bg-highlight-soft text-highlight border-highlight/25",
  warning: "bg-warning-soft text-warning border-warning/30",
  error: "bg-danger-soft text-danger border-danger/30",
  danger: "bg-danger-soft text-danger border-danger/30",
  info: "bg-w-5 text-w-70 border-w-10",
};

const sizes = {
  sm: "h-5 pl-1.5 pr-[5px] text-[11px]",
  md: "h-5 pl-1.5 pr-[5px] text-[11px]",
  lg: "h-6 pl-2 pr-1.5 text-[11px]",
};

export default function Badge({
  children,
  variant = "default",
  size = "md",
  dot = false,
  icon,
  className,
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-none border font-mono leading-none font-medium uppercase tracking-[0.02em]",
        variants[variant] || variants.default,
        sizes[size] || sizes.md,
        className
      )}
    >
      {dot && <span className="size-1 shrink-0 bg-current" />}
      {icon && <span className="material-symbols-outlined text-[12px]">{icon}</span>}
      {children}
    </span>
  );
}
