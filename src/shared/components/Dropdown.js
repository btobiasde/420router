"use client";

import { cn } from "@/shared/utils/cn";

export default function Dropdown({
  open = false,
  align = "right",
  className,
  children,
  ...props
}) {
  if (!open) return null;

  return (
    <div
      role="menu"
      className={cn(
        "absolute top-full z-50 mt-1 min-w-[180px] rounded-none border border-w-16 bg-surface-2 py-1 shadow-[var(--shadow-popup)]",
        "popup-enter origin-top",
        align === "left" ? "left-0" : "right-0",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

Dropdown.Item = function DropdownItem({ children, danger = false, active = false, className, ...props }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(
        "flex h-8 w-full items-center gap-2 px-2.5 text-left text-[13px]",
        "transition-[background-color,color] duration-150 ease-terminal",
        "focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
        danger
          ? "text-danger hover:bg-danger-soft"
          : active
            ? "bg-w-10 text-foreground"
            : "text-w-90 hover:bg-w-8 hover:text-foreground",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
};
