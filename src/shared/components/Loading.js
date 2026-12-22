"use client";

import { cn } from "@/shared/utils/cn";

const sizes = {
  xs: "size-3",
  sm: "size-3.5",
  md: "size-4",
  lg: "size-5",
  xl: "size-8",
};

export function Spinner({ size = "md", className, label = "Loading" }) {
  return (
    <span
      role="status"
      aria-label={label}
      className={cn("inline-flex shrink-0 items-center justify-center text-current", sizes[size] || sizes.md, className)}
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className="spinner-svg block size-full animate-spin"
        fill="none"
      >
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" opacity="0.2" />
        <path d="M14.5 8a6.5 6.5 0 0 0-6.5-6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" />
      </svg>
    </span>
  );
}

function SkelLine({ className }) {
  return <div className={cn("skel", className)} />;
}

export function PageLoading({ message }) {
  return (
    <div className="flex flex-col gap-8" role="status" aria-busy="true" aria-label={message || "Loading page"}>
      <div className="flex flex-col gap-3">
        <SkelLine className="h-7 w-48" />
        <SkelLine className="h-3.5 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-3 bg-surface px-5 pb-5 pt-[18px]">
            <SkelLine className="h-3 w-24" />
            <SkelLine className="h-7 w-32" />
            <SkelLine className="h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="border border-w-10 bg-surface">
        <div className="flex h-11 items-center justify-between border-b border-w-8 px-4">
          <SkelLine className="h-3 w-28" />
          <SkelLine className="h-6 w-20" />
        </div>
        <div className="flex flex-col">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex h-10 items-center gap-4 border-b border-w-5 px-4 last:border-b-0">
              <SkelLine className="h-3 w-40" />
              <SkelLine className="h-3 w-16" />
              <SkelLine className="ml-auto h-3 w-24" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Skeleton({ className, ...props }) {
  return <div className={cn("skel rounded-none", className)} {...props} />;
}

export function CardSkeleton() {
  return (
    <div className="flex flex-col gap-3 border border-w-10 bg-surface p-4">
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="size-8" />
      </div>
      <Skeleton className="h-8 w-16" />
      <Skeleton className="h-3 w-20" />
    </div>
  );
}

export default function Loading({ type = "spinner", ...props }) {
  switch (type) {
    case "page":
      return <PageLoading {...props} />;
    case "skeleton":
      return <Skeleton {...props} />;
    case "card":
      return <CardSkeleton {...props} />;
    default:
      return <Spinner {...props} />;
  }
}
