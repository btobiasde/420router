"use client";

import SharedTooltip from "@/shared/components/Tooltip";

export default function Tooltip({ text }) {
  return (
    <SharedTooltip text={text}>
      <span className="material-symbols-outlined text-[14px] text-muted cursor-help">help</span>
    </SharedTooltip>
  );
}
