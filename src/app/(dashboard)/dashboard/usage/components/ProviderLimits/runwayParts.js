"use client";

import { formatSpan, runwayText, runwayTone } from "@/shared/utils/runway.js";
import { formatCredit, formatResetWhen } from "./utils";

export { formatCredit };

export const RUNWAY_TONES = { danger: "text-danger", warning: "text-warning", ok: "text-w-90", muted: "text-muted" };

export function RunwayNote({ runway, className = "" }) {
  const text = runwayText(runway);
  return text ? <span className={`${RUNWAY_TONES[runwayTone(runway)]} ${className}`}>{text}</span> : null;
}

export function runwayStatement(runway) {
  if (runway.state === "unknown") return "No limit reported";
  return runway.state === "ends" ? `About ${formatSpan(runway.hours)} left` : runwayText(runway);
}

export function runwayDetail(runway) {
  const until = runway.state === "ends" ? formatResetWhen(runway.endsAt) : null;
  const reset = runway.state === "lasts" || runway.state === "spent" ? formatResetWhen(runway.resetAt) : null;
  return [runway.credit && `${formatCredit(runway.credit)} balance`, until && `until ${until}`, reset && `resets ${reset}`].filter(Boolean).join(", ");
}
