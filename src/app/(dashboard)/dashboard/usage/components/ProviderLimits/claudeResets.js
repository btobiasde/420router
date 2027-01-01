export const CLEARS_NAMES = {
  five_hour: "session",
  seven_day: "weekly (all models)",
  seven_day_overage_included: "weekly incl. overage",
  seven_day_opus: "Opus weekly",
  seven_day_sonnet: "Sonnet weekly",
};

export function clearsLabel(clears) {
  const names = [...new Set((clears || []).map((c) => CLEARS_NAMES[c] || c))];
  return names.join(" + ");
}

export function isGrantUsable(g, now = Date.now()) {
  if (!g || g.paused) return false;
  if (!(Number(g.resetsLeft) > 0)) return false;
  if (g.endsAt && new Date(g.endsAt).getTime() <= now) return false;
  if (g.startsAt && new Date(g.startsAt).getTime() > now) return false;
  return g.usableNow === true;
}

export function grantState(g, now = Date.now()) {
  if (!(Number(g.resetsLeft) > 0)) return { label: "Used", tone: "text-muted" };
  if (g.paused) return { label: "Paused", tone: "text-muted" };
  if (g.endsAt && new Date(g.endsAt).getTime() <= now) return { label: "Expired", tone: "text-muted" };
  if (g.startsAt && new Date(g.startsAt).getTime() > now) return { label: "Not started", tone: "text-muted" };
  if (g.usableNow) return { label: "Available", tone: "text-highlight" };
  return { label: g.useRequiresLimit ? "Only at limit" : "Unavailable", tone: "text-warning" };
}

export function openGrants(resetCredits, now = Date.now()) {
  return (resetCredits?.grants || []).filter((g) => Number(g.resetsLeft) > 0 && !g.paused
    && !(g.endsAt && new Date(g.endsAt).getTime() <= now)
    && !(g.startsAt && new Date(g.startsAt).getTime() > now));
}

export function usableGrants(resetCredits, now = Date.now()) {
  return (resetCredits?.grants || []).filter((g) => isGrantUsable(g, now));
}
