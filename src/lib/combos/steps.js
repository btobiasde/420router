// A combo is a chain of steps. A step names a model and, optionally, the
// accounts it may use; the same model can appear in several steps (first the
// plan key, later the pay-as-you-go key). `models` on a combo is always the
// list of models of the steps that are switched on.

export function normalizeSteps(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const model = String((typeof entry === "string" ? entry : entry?.model) || "").trim();
    if (!model) return [];
    const accounts = Array.isArray(entry?.accounts)
      ? [...new Set(entry.accounts.filter((id) => typeof id === "string" && id))]
      : [];
    return [{ model, ...(accounts.length ? { accounts } : {}), ...(entry?.off === true ? { off: true } : {}) }];
  });
}

export const activeSteps = (steps) => steps.filter((step) => !step.off);
export const activeModels = (steps) => activeSteps(steps).map((step) => step.model);

/** A chain with steps but none switched on would make the combo name unknown. */
export function allStepsOff(raw) {
  const steps = normalizeSteps(raw);
  return steps.length > 0 && activeSteps(steps).length === 0;
}

const prefixOf = (model) => model.split("/")[0];

/**
 * Steps that belong to a `models` list. The list can change without the steps
 * (model update suggestion, API client, older release), so accounts are only
 * kept where the step still points at the same provider.
 */
export function alignSteps(steps, models) {
  const wanted = Array.isArray(models) ? models : [];
  const active = activeSteps(steps);
  if (active.length === wanted.length) {
    let i = 0;
    return steps.map((step) => {
      if (step.off) return step;
      const model = wanted[i++];
      if (model === step.model) return step;
      return prefixOf(model) === prefixOf(step.model) ? { ...step, model } : { model };
    });
  }
  const pool = [...active];
  return wanted.map((model) => {
    const index = pool.findIndex((step) => step.model === model);
    return index === -1 ? { model } : pool.splice(index, 1)[0];
  });
}
