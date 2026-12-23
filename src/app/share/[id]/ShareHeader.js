"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Badge, BrandMark, Button, SegmentedControl } from "@/shared/components/ui";
import RowMenu from "@/shared/components/RowMenu";
import { formatAgo, formatInt } from "@/shared/utils/format";
import { GITHUB_CONFIG } from "@/shared/constants/config";
import { cn } from "@/shared/utils/cn";

const PERIODS = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];
const TICK_MS = 1000;

export function Brand() {
  return (
    <a href={GITHUB_CONFIG.repoUrl} target="_blank" rel="noopener noreferrer" title="420router on GitHub" className="flex items-center gap-2.5">
      <BrandMark className="size-4 text-foreground" />
      <span className="ui-display text-[16px] leading-6 tracking-[-0.025em] text-foreground">420router</span>
    </a>
  );
}

function UpdatedAgo({ at }) {
  const [now, setNow] = useState(at);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return <span className="hidden sm:inline">Updated {formatAgo(at, Math.max(now, at))}</span>;
}

UpdatedAgo.propTypes = { at: PropTypes.number.isRequired };

export function TopBar({ inFlight, updatedAt, paused, onTogglePause }) {
  return (
    <div className="flex h-8 items-center justify-between gap-3">
      <Brand />
      <div className="flex items-center gap-3 font-mono text-[11px] text-muted">
        {updatedAt ? <UpdatedAgo at={updatedAt} /> : null}
        <span className="flex items-center gap-1.5 text-w-80">
          <span aria-hidden="true" className={cn("size-1.5", inFlight > 0 ? "bg-highlight" : "bg-w-24")} />
          {paused ? "Paused" : inFlight > 0 ? `${formatInt(inFlight)} in flight` : "Idle"}
        </span>
        <Button
          size="xs"
          variant="ghost"
          icon={paused ? "play_arrow" : "pause"}
          aria-label={paused ? "Resume live updates" : "Pause live updates"}
          onClick={onTogglePause}
        />
      </div>
    </div>
  );
}

TopBar.propTypes = {
  inFlight: PropTypes.number.isRequired,
  updatedAt: PropTypes.number,
  paused: PropTypes.bool.isRequired,
  onTogglePause: PropTypes.func.isRequired,
};

export function KeyHeader({ summary, revealedKey, copied, busy, period, onPeriod, onReveal, onCopy, onRegenerate }) {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="ui-display truncate text-[24px] leading-8 tracking-[-0.025em] text-foreground">{summary.name}</h1>
          <Badge variant={summary.isActive ? "success" : "neutral"} dot>{summary.isActive ? "Active" : "Inactive"}</Badge>
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <code className="min-w-0 break-all font-mono text-[13px] text-w-70">{revealedKey || summary.maskedKey}</code>
          <Button size="xs" variant="ghost" icon={revealedKey ? "visibility_off" : "visibility"} aria-label={revealedKey ? "Hide key" : "Reveal key"} disabled={busy} onClick={onReveal} />
          <Button size="xs" variant="ghost" icon={copied ? "check" : "content_copy"} aria-label={copied ? "Copied" : "Copy key"} disabled={busy} onClick={onCopy} />
          <RowMenu label="More key actions" items={[{ label: "Regenerate key", icon: "refresh", danger: true, onClick: onRegenerate }]} />
        </div>
      </div>
      <SegmentedControl options={PERIODS} value={period} onChange={onPeriod} className="self-start md:self-auto" />
    </div>
  );
}

KeyHeader.propTypes = {
  summary: PropTypes.object.isRequired,
  revealedKey: PropTypes.string.isRequired,
  copied: PropTypes.bool.isRequired,
  busy: PropTypes.bool.isRequired,
  period: PropTypes.string.isRequired,
  onPeriod: PropTypes.func.isRequired,
  onReveal: PropTypes.func.isRequired,
  onCopy: PropTypes.func.isRequired,
  onRegenerate: PropTypes.func.isRequired,
};
