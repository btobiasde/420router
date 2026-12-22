import { getSettings } from "@/lib/localDb";

export const AGENT_SLOT_WAIT_MS = 30 * 1000;
export const AGENT_SLOT_POLL_MS = 1000;
export const AGENT_LIMIT_RETRY_AFTER_S = 5;

// On `global` because Next bundles this module more than once.
if (!global._agentSlots) global._agentSlots = { running: new Map(), queue: [], limits: {}, poll: null };
const state = global._agentSlots;

async function refreshLimits() {
  try {
    state.limits = (await getSettings()).agentLimits || {};
  } catch {
    // Keep the last known limits.
  }
}

// The limit that currently has no free slot for this pair, or null.
function blockedBy(providerId, modelId) {
  const limit = Object.hasOwn(state.limits, providerId) ? state.limits[providerId] : null;
  if (!limit) return null;
  const used = state.running.get(providerId);
  const total = used?.total || 0;
  if (limit.max > 0 && total >= limit.max) return { scope: providerId, running: total, max: limit.max };
  const modelMax = limit.models && Object.hasOwn(limit.models, modelId) ? limit.models[modelId] : 0;
  const ofModel = used?.models.get(modelId) || 0;
  if (modelMax > 0 && ofModel >= modelMax) return { scope: `${providerId}/${modelId}`, running: ofModel, max: modelMax };
  return null;
}

// Synchronous, so check and increment cannot interleave with another request.
function grant(providerId, modelId) {
  let used = state.running.get(providerId);
  if (!used) state.running.set(providerId, (used = { total: 0, models: new Map() }));
  used.total += 1;
  used.models.set(modelId, (used.models.get(modelId) || 0) + 1);

  let held = true;
  return function release() {
    if (!held) return;
    held = false;
    used.total -= 1;
    const left = used.models.get(modelId) - 1;
    if (left > 0) used.models.set(modelId, left);
    else used.models.delete(modelId);
    if (used.total === 0) state.running.delete(providerId);
    if (state.queue.length) wakeAgentSlots();
  };
}

function dequeue(waiter) {
  const index = state.queue.indexOf(waiter);
  if (index === -1) return false;
  state.queue.splice(index, 1);
  clearTimeout(waiter.timer);
  waiter.signal?.removeEventListener?.("abort", waiter.onAbort);
  if (!state.queue.length && state.poll) {
    clearInterval(state.poll);
    state.poll = null;
  }
  return true;
}

// FIFO, but a waiter blocked by its own model limit does not hold back others.
function pump() {
  for (const waiter of [...state.queue]) {
    if (blockedBy(waiter.providerId, waiter.modelId)) continue;
    if (dequeue(waiter)) waiter.resolve({ release: grant(waiter.providerId, waiter.modelId) });
  }
}

/** Re-read the limits and admit waiters, e.g. right after an admin changed them. */
export async function wakeAgentSlots() {
  await refreshLimits();
  pump();
}

/**
 * Reserve one agent slot. Resolves to { release } or, without a slot, to
 * { aborted: true } or { blocked: { scope, running, max } }. `waitedMs` is the
 * time spent in the queue.
 */
export async function acquireAgentSlot({ providerId, modelId, waitMs = AGENT_SLOT_WAIT_MS, signal = null }) {
  await refreshLimits();
  // Older waiters first, so a new request cannot overtake them.
  pump();
  const blocked = blockedBy(providerId, modelId);
  if (!blocked) return { release: grant(providerId, modelId), waitedMs: 0 };
  if (signal?.aborted) return { aborted: true, waitedMs: 0 };
  if (!(waitMs > 0)) return { blocked, waitedMs: 0 };

  const startedAt = Date.now();
  return new Promise((done) => {
    const waiter = { providerId, modelId, signal };
    waiter.resolve = (result) => done({ ...result, waitedMs: Date.now() - startedAt });
    waiter.onAbort = () => {
      if (dequeue(waiter)) waiter.resolve({ aborted: true });
    };
    waiter.timer = setTimeout(() => {
      pump();
      if (dequeue(waiter)) waiter.resolve({ blocked: blockedBy(providerId, modelId) || blocked });
    }, waitMs);
    signal?.addEventListener?.("abort", waiter.onAbort, { once: true });
    state.queue.push(waiter);
    state.poll ??= setInterval(wakeAgentSlots, AGENT_SLOT_POLL_MS);
  });
}

export function getAgentSlotStatus(providerId) {
  const used = state.running.get(providerId);
  return {
    inFlight: { total: used?.total || 0, models: Object.fromEntries(used?.models || []) },
    waiting: state.queue.filter((w) => w.providerId === providerId).length,
  };
}
