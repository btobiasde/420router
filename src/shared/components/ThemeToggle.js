"use client";

import { useTheme } from "@/shared/hooks/useTheme";
import { cn } from "@/shared/utils/cn";

export default function ThemeToggle({ className, variant = "default" }) {
  const { isDark, toggleTheme } = useTheme();

  const variants = {
    default: cn(
      "flex items-center justify-center size-8 rounded-none",
      "text-muted hover:text-foreground",
      "hover:bg-w-5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
    ),
    card: cn(
      "flex items-center justify-center size-8 rounded-none",
      "bg-surface-2 hover:bg-w-10",
      "border border-w-10",
      "text-muted hover:text-foreground",
      "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
    ),
    chip: cn(
      "flex size-8 items-center justify-center rounded-none leading-none",
      "tick-corners border border-w-10 bg-transparent",
      "font-mono text-[13px] font-normal uppercase tracking-[0.02em] text-w-70",
      "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
      "hover:border-w-20 hover:text-foreground"
    ),
  };

  return (
    <button
      onClick={toggleTheme}
      className={cn(variants[variant] || variants.default, className)}
      aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
      title={`Switch to ${isDark ? "light" : "dark"} mode`}
    >
      <span className={cn("material-symbols-outlined", variant === "chip" ? "text-[14px] text-icon" : "text-[18px]")}>
        {isDark ? "light_mode" : "dark_mode"}
      </span>
    </button>
  );
}
