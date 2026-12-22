"use client";

import { cn } from "@/shared/utils/cn";

export default function SegmentedControl({
  options = [],
  value,
  onChange,
  size = "md",
  className,
}) {
  const sizes = {
    sm: "h-[22px] px-2 text-xs",
    md: "h-[30px] px-3 text-[13px]",
    lg: "h-9 px-3 text-[13px]",
  };

  return (
    <div
      className={cn(
        "inline-flex items-stretch overflow-x-auto rounded-none",
        "bg-transparent border border-w-10 divide-x divide-w-10",
        className
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "inline-flex shrink-0 items-center font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
            sizes[size] || sizes.md,
            value === option.value
              ? "bg-w-10 text-foreground"
              : "text-w-70 hover:text-foreground"
          )}
        >
          {option.icon && (
            <span className="material-symbols-outlined text-[14px] mr-1.5 align-[-2px]">
              {option.icon}
            </span>
          )}
          {option.label}
        </button>
      ))}
    </div>
  );
}
