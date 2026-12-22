// Validation for model rewrite rules ("<from>" -> "<provider>/<model>").
// Shared by the API route and the client form so both reject the same input.

export const RULE_NAME_MAX = 120;
// Model ids in this codebase: letters, digits, and . _ - : @ / plus an optional
// thinking suffix "(level)". No spaces, no quotes, no control characters.
const NAME_RE = /^[A-Za-z0-9._:@/-]+(\([A-Za-z0-9._-]+\))?$/;

function clean(v) {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * @param {{from?: string, to?: string}} input
 * @param {{from: string, to: string}[]} existing  current rules, for loop detection
 * @returns {{ok: true, rule: {from: string, to: string}} | {ok: false, message: string, field?: string}}
 */
export function validateRule(input, existing = []) {
  const from = clean(input?.from);
  const to = clean(input?.to);

  if (!from) return { ok: false, field: "from", message: "Source model is required" };
  if (!to) return { ok: false, field: "to", message: "Target model is required" };
  if (from.length > RULE_NAME_MAX || to.length > RULE_NAME_MAX) {
    return { ok: false, field: from.length > RULE_NAME_MAX ? "from" : "to", message: `Model names are limited to ${RULE_NAME_MAX} characters` };
  }
  if (!NAME_RE.test(from)) return { ok: false, field: "from", message: "Source model contains invalid characters" };
  if (!NAME_RE.test(to)) return { ok: false, field: "to", message: "Target model contains invalid characters" };

  const slash = to.indexOf("/");
  if (slash <= 0 || slash === to.length - 1) {
    return { ok: false, field: "to", message: "Target must be provider/model, e.g. cc/claude-opus-5-5" };
  }
  if (from === to) return { ok: false, field: "to", message: "A rule cannot point at itself" };

  // Target resolved through another rule would chain; rules resolve exactly
  // once, so a chain silently stops at the first hop. Reject it up front.
  const others = existing.filter((r) => r.from !== from);
  const targetBare = to.slice(slash + 1);
  if (others.some((r) => r.from === to || r.from === targetBare)) {
    return { ok: false, field: "to", message: "Target is itself rewritten by another rule - point at the final model instead" };
  }
  if (others.some((r) => r.to === from || r.to.slice(r.to.indexOf("/") + 1) === from)) {
    return { ok: false, field: "from", message: "Another rule already points at this model - chained rules are not applied" };
  }

  return { ok: true, rule: { from, to } };
}
