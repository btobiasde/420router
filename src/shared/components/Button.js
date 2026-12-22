"use client";

import Link from "next/link";
import { cn } from "@/shared/utils/cn";
import { Spinner } from "./Loading";

const variants = {
  primary:
    "tick-corners tick-out border text-accent-foreground [--plate:var(--color-accent)] hover:[--plate:var(--color-accent-strong)] active:[--plate:var(--color-accent-press)] disabled:opacity-50",
  secondary:
    "tick-corners border border-w-10 bg-background text-w-90 hover:border-w-16 hover:bg-surface hover:text-foreground active:bg-surface-2 disabled:opacity-50",
  outline:
    "border border-w-10 bg-transparent text-w-90 hover:border-w-16 hover:bg-w-5 active:bg-w-8 disabled:opacity-50",
  ghost:
    "text-w-90 hover:bg-w-5 hover:text-foreground active:bg-w-8 disabled:opacity-50",
  danger:
    "tick-corners tick-danger text-danger hover:bg-danger-soft active:bg-danger-soft disabled:opacity-50",
  success:
    "bg-highlight text-accent-foreground hover:bg-highlight/90 active:bg-highlight/80 disabled:opacity-50",
};

const sizes = {
  xs: "h-6 px-2 text-xs gap-1",
  sm: "h-7 px-2.5 text-[13px] gap-1.5",
  md: "h-8 px-3 text-[13px] gap-1.5",
  lg: "h-9 px-3 text-[13px] gap-1.5",
  icon: "size-6 px-0",
};

export default function Button({
  children,
  variant = "primary",
  size = "md",
  icon,
  iconRight,
  disabled = false,
  loading = false,
  fullWidth = false,
  href,
  className,
  ...props
}) {
  const classNameValue = cn(
    "inline-flex select-none items-center justify-center rounded-none font-medium tracking-[-0.13px] [&_svg]:size-3.5",
    "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
    "focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 focus:outline-none",
    "disabled:cursor-not-allowed",
    variants[variant] || variants.primary,
    sizes[size] || sizes.md,
    fullWidth && "w-full",
    className
  );

  if (href) {
    return (
      <Link href={href} className={classNameValue} {...props}>
        {icon ? (
          <span className="material-symbols-outlined text-[14px]">{icon}</span>
        ) : null}
        {children}
        {iconRight ? (
          <span className="material-symbols-outlined text-[14px]">{iconRight}</span>
        ) : null}
      </Link>
    );
  }

  return (
    <button
      className={classNameValue}
      disabled={disabled || loading}
      {...props}
    >
      {loading || icon === "progress_activity" ? (
        <Spinner size="sm" className="text-current" />
      ) : icon ? (
        <span className="material-symbols-outlined text-[14px]">{icon}</span>
      ) : null}
      {children}
      {iconRight && !loading && (
        <span className="material-symbols-outlined text-[14px]">{iconRight}</span>
      )}
    </button>
  );
}
