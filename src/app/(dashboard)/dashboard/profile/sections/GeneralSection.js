"use client";

import { Card } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";

const THEME_OPTIONS = ["light", "dark", "system"];

export default function GeneralSection({ theme, setTheme }) {
  return (
    <Card id="interface" className="flex h-full scroll-mt-24 flex-col">
      <div className="mb-4 flex items-center gap-3">
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">palette</span>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-medium tracking-tight">Interface</h3>
          <p className="text-xs text-w-70">Theme</p>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div id="theme" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">Theme</p>
            <p className="text-xs text-w-70">Light, dark or follow the system</p>
          </div>
          <div className="inline-flex shrink-0 p-1 bg-w-5">
            {THEME_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={theme === option}
                onClick={() => setTheme(option)}
                className={cn(
                  "flex h-8 items-center justify-center gap-1.5 px-3 font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
                  theme === option ? "bg-w-10 text-foreground" : "text-w-70 hover:text-foreground"
                )}
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  {option === "light" ? "light_mode" : option === "dark" ? "dark_mode" : "contrast"}
                </span>
                <span className="capitalize text-xs">{option}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
