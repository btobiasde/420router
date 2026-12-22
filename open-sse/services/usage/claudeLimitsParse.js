// Pure parsers for the Claude OAuth usage payload. No imports on purpose: the
// dashboard bundles this for the browser, and claude.js pulls in fetch/proxy code.

// Free "limit reset" grants (Anthropic program id "cedar_ember").
// Shape: { eligible, next_grant_id, grants: [{ id, resets_left, ends_at, paused, clears }] }
export function parseClaudeResetGrants(block) {
  if (!block?.eligible || !Array.isArray(block.grants)) return null;
  const grants = block.grants.filter((g) => g?.id && !g.paused && Number(g.resets_left) > 0);
  const next = grants.find((g) => g.id === block.next_grant_id) || grants[0] || null;
  return {
    availableCount: grants.reduce((sum, g) => sum + Number(g.resets_left), 0),
    nextGrantId: next?.id || null,
    expiresAt: next?.ends_at || null,
    clears: next?.clears || [],
    cooldownUntil: block.cooldown_until || null,
    weeklyResetsAt: block.weekly_resets_at || null,
    grants: block.grants.filter((g) => g?.id).map((g) => ({
      id: g.id,
      label: g.label || "",
      resetsLeft: Number(g.resets_left) || 0,
      resetsTotal: Number(g.resets_total) || 0,
      startsAt: g.starts_at || null,
      endsAt: g.ends_at || null,
      clears: Array.isArray(g.clears) ? g.clears : [],
      paused: g.paused === true,
      usableNow: g.usable_now === true,
      useRequiresLimit: g.use_requires_limit !== false,
    })),
  };
}

// The `limits` array is what claude.ai renders on its usage page: one row per
// window (session, weekly all models, weekly per model), each with its own
// reset time.
//
// Two traps in this payload:
// - `is_active` is NOT "valid". It marks the window that currently binds (the
//   one that would block the next request). Weekly rows are routinely
//   is_active:false while still being real limits - never filter on it.
// - A scoped row's `percent` is measured against the model's OWN cap. claude.ai
//   shows the model as a share of the weekly limit instead, which comes from
//   `weekly_scoped_shares` (linked by index into `limits`):
//     used_percent_of_weekly      - this model's usage as % of the weekly limit
//     allowance_percent_of_weekly - how much of the weekly this model may use
const LIMIT_KIND_ORDER = { session: 0, weekly_all: 1, weekly_scoped: 2 };

function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function parseClaudeLimits(limits, shares) {
  if (!Array.isArray(limits)) return [];
  const shareByIndex = new Map();
  for (const s of Array.isArray(shares) ? shares : []) {
    if (Number.isInteger(s?.limit_index)) shareByIndex.set(s.limit_index, s);
  }
  return limits
    .map((l, index) => ({ l, index }))
    .filter(({ l }) => l && typeof l.percent === "number" && LIMIT_KIND_ORDER[l.kind] !== undefined)
    .map(({ l, index }) => {
      const model = l.scope?.model || null;
      const share = shareByIndex.get(index);
      return {
        kind: l.kind,
        group: typeof l.group === "string" ? l.group : null,
        percent: Math.max(0, Math.min(100, l.percent)),
        severity: typeof l.severity === "string" ? l.severity : null,
        resetsAt: l.resets_at || null,
        binding: l.is_active === true,
        model: model ? { id: model.id || null, name: model.display_name || model.id || null } : null,
        shareOfWeekly: share
          ? { used: num(share.used_percent_of_weekly), allowance: num(share.allowance_percent_of_weekly) }
          : null,
      };
    })
    .sort((a, b) => LIMIT_KIND_ORDER[a.kind] - LIMIT_KIND_ORDER[b.kind]
      || String(a.model?.name || "").localeCompare(String(b.model?.name || "")));
}

// Where the weekly usage came from (Claude Code, chat, cowork, ...).
export function parseWeeklyBreakdown(block) {
  if (!block || !Array.isArray(block.rows)) return null;
  const rows = block.rows
    .filter((r) => r && typeof r.display_name === "string")
    .map((r) => ({ key: r.key || r.display_name, name: r.display_name, percentOfLimit: num(r.percent_of_limit) ?? 0 }));
  return rows.length ? { windowStartedAt: block.window_started_at || null, rows } : null;
}
