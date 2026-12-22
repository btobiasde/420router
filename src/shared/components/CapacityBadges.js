"use client";

import { CAPACITY_META } from "@/shared/constants/models";
import { cn } from "@/shared/utils/cn";
import Tooltip from "./Tooltip";

const EXTRA_META = {
  pdf: { icon: "picture_as_pdf", label: "PDF", desc: "Supports PDF input" },
  audioInput: { icon: "graphic_eq", label: "Audio", desc: "Supports audio input" },
  videoInput: { icon: "movie", label: "Video", desc: "Supports video input" },
};

const META = { ...CAPACITY_META, ...EXTRA_META };

// Render small icon badges for a model's capabilities (only those set true).
// colorOverride: force a single color class for all badges (default: neutral icon token).
// size: icon font-size in px (default 16).
export default function CapacityBadges({ caps, className = "", colorOverride, size = 16 }) {
  if (!caps) return null;
  const active = Object.keys(META).filter((k) => caps[k]);
  if (active.length === 0) return null;

  return (
    <span className={`inline-flex shrink-0 items-center gap-0.5 ${className}`}>
      {active.map((k) => (
        <Tooltip key={k} text={`${META[k].label} - ${META[k].desc}`}>
          <span
            className={cn("material-symbols-outlined cursor-help leading-none text-icon", colorOverride)}
            style={{ fontSize: `${size}px` }}
            aria-label={META[k].label}
          >
            {META[k].icon}
          </span>
        </Tooltip>
      ))}
    </span>
  );
}
