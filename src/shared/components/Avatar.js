"use client";

import { cn } from "@/shared/utils/cn";

export default function Avatar({
  src,
  alt = "Avatar",
  name,
  size = "md",
  className,
}) {
  const sizes = {
    xs: "size-6 text-[11px]",
    sm: "size-8 text-[12px]",
    md: "size-10 text-[13px]",
    lg: "size-12 text-[14px]",
    xl: "size-16 text-[18px]",
  };

  const getInitials = (value) => {
    if (!value) return "?";
    const parts = value.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return value.substring(0, 2).toUpperCase();
  };

  if (src) {
    return (
      <div
        className={cn(
          "rounded-none bg-cover bg-center bg-no-repeat border border-w-10",
          sizes[size] || sizes.md,
          className
        )}
        style={{ backgroundImage: `url(${src})` }}
        role="img"
        aria-label={alt}
      />
    );
  }

  return (
    <div
      className={cn(
        "rounded-none flex items-center justify-center font-mono font-medium",
        "bg-surface-2 border border-w-10 text-foreground",
        sizes[size] || sizes.md,
        className
      )}
      role="img"
      aria-label={alt}
    >
      {getInitials(name)}
    </div>
  );
}
