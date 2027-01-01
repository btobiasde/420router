"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/utils/cn";

const MEDIA_KINDS = [
  { segment: "embedding", label: "Embedding" },
  { segment: "image", label: "Text to image" },
  { segment: "video", label: "Video" },
  { segment: "tts", label: "Text to speech" },
  { segment: "stt", label: "Speech to text" },
  { segment: "systemone", label: "System One" },
  { segment: "web", label: "Web" },
];

const BASE_PATH = "/dashboard/media-providers";

export default function MediaProvidersLayout({ children }) {
  const pathname = usePathname() || "";
  const rest = pathname.startsWith(BASE_PATH) ? pathname.slice(BASE_PATH.length).split("/").filter(Boolean) : [];
  const current = rest[0] || "";
  const showRow = rest.length < 2;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {showRow && (
        <nav aria-label="Media kinds" className="no-scrollbar flex min-w-0 items-stretch overflow-x-auto border-b border-w-10">
          {MEDIA_KINDS.map((kind) => {
            const active = current === kind.segment;
            return (
              <Link
                key={kind.segment}
                href={`${BASE_PATH}/${kind.segment}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-9 shrink-0 items-center px-3 text-[13px] font-medium transition-[background-color,color] duration-150 ease-terminal",
                  "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5",
                  active ? "text-foreground after:bg-foreground" : "text-w-70 hover:text-foreground"
                )}
              >
                {kind.label}
              </Link>
            );
          })}
        </nav>
      )}
      {children}
    </div>
  );
}
