// Hands each combo member the settings of its step and brings a request back to
// a full plan when every later step failed.

import { lowerCap } from "open-sse/services/effortCap.js";

const QUEUE_STATUSES = new Set([401, 402, 403, 404, 408, 429]);
const mayQueue = (status) => QUEUE_STATUSES.has(status) || status >= 500;

/**
 * @param {Array|null} steps - active steps of the combo
 * @param {number} total - members the combo may try one after another (0: they run in parallel)
 * @param {object} outer - options of the surrounding step when the combo is nested
 */
export function createStepPlan(steps, total, outer = {}, previousConnection = null) {
  const open = new Map();
  for (const step of steps || []) {
    if (!open.has(step.model)) open.set(step.model, []);
    open.get(step.model).push(step);
  }
  // Repeated model names are resolved FIFO. Rotating just the model list would
  // select the same failed step again. Move the entire step, including its cap.
  if (previousConnection) {
    for (const list of open.values()) {
      const index = list.findIndex(step => step.accounts?.includes(previousConnection));
      if (list.length > 1 && index >= 0) list.push(...list.splice(0, index + 1));
    }
  }
  let calls = 0;
  let full = null;

  return {
    take(model) {
      calls += 1;
      const list = open.get(model);
      const step = list?.length > 1 ? list.shift() : list?.[0];
      const accounts = step?.accounts || null;
      const maxEffort = lowerCap(step?.maxEffort, outer.maxEffort);
      return {
        step: step || null,
        accounts,
        maxEffort,
        hasNextStep: calls < total || (total > 0 && outer.hasNextStep === true),
        onSlotsFull: () => { full ??= { model, step: step || null, accounts, maxEffort }; },
      };
    },
    async finish(pending, run) {
      const response = await pending;
      if (!full || response.ok || !mayQueue(response.status)) return response;
      if (outer.hasNextStep) {
        outer.onSlotsFull?.();
        return response;
      }
      return run(full.model, { step: full.step, accounts: full.accounts, maxEffort: full.maxEffort, hasNextStep: false, waitForSlot: true });
    },
  };
}
