// Rules of the Limits page: for one model of one provider, cap the effort, send
// it to another model, or both. Shared by the API and the form.

export const EFFORT_LEVELS = ["xhigh", "high", "medium", "low"];
const NAME = /^[A-Za-z0-9._:@/-]{1,160}$/;

export const ruleId = (provider, model) => `${provider}/${model}`;

/** @returns {{ ok: true, rule: object } | { ok: false, message: string }} */
export function normalizeLimitRule(input, now = Date.now()) {
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const provider = text(input?.provider), model = text(input?.model), to = text(input?.to) || null;
  const maxEffort = text(input?.maxEffort) || null;
  const untilMs = input?.until ? Date.parse(input.until) : null;
  const fail = (message) => ({ ok: false, message });
  if (!NAME.test(provider) || !NAME.test(model)) return fail("Choose a model");
  if (maxEffort && !EFFORT_LEVELS.includes(maxEffort)) return fail("Unknown effort level");
  if (to && !NAME.test(to)) return fail("The target model has an invalid name");
  if (!to && !maxEffort) return fail("Set a highest effort or a target model");
  if (untilMs !== null && !(untilMs > now)) return fail("The end must be in the future");
  return {
    ok: true,
    rule: { provider, model, maxEffort, to, until: untilMs === null ? null : new Date(untilMs).toISOString(), onReset: untilMs !== null && input?.onReset === true, createdAt: new Date(now).toISOString() },
  };
}

/** What a rule does, in a few words. */
export function ruleText({ maxEffort, to }) {
  return [to && `sent to ${to}`, maxEffort && `effort up to ${maxEffort}`].filter(Boolean).join(", ");
}
