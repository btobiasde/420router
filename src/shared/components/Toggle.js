"use client";

import { cn } from "@/shared/utils/cn";

export default function Toggle({
  checked = false,
  onChange,
  label,
  description,
  disabled = false,
  size = "md",
  className,
  title,
  "aria-label": ariaLabel,
}) {
  const sizes = {
    sm: { track: "w-6 h-3.5", thumb: "size-2", left: "left-[3px]", right: "right-[3px]" },
    md: { track: "w-7 h-4", thumb: "size-2.5", left: "left-[3px]", right: "right-[3px]" },
    lg: { track: "w-8 h-[18px]", thumb: "size-3", left: "left-[3px]", right: "right-[3px]" },
  };

  const current = sizes[size] || sizes.md;

  const handleClick = () => {
    if (!disabled && onChange) onChange(!checked);
  };

  return (
    <div
      className={cn(
        "flex items-center gap-3",
        disabled && "opacity-50 cursor-not-allowed",
        className
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel || label || title}
        title={title}
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "relative inline-flex shrink-0 cursor-pointer items-center rounded-none border border-w-16",
          "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
          "focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70",
          checked ? "bg-highlight" : "bg-transparent",
          current.track,
          disabled && "cursor-not-allowed"
        )}
      >
        <span
          className={cn(
            "pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-none",
            "transition-[background-color,border-color,color,opacity] duration-[120ms] ease-out",
            current.thumb,
            checked ? cn("bg-[#04140d]", current.right) : cn("bg-w-40", current.left)
          )}
        />
      </button>
      {(label || description) && (
        <div className="flex flex-col">
          {label && (
            <span className="text-[13px] font-medium text-foreground">{label}</span>
          )}
          {description && (
            <span className="text-[12px] text-muted">{description}</span>
          )}
        </div>
      )}
    </div>
  );
}
