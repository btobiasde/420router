// Combo strategy "spread": every agent (one conversation) gets a home on the
// account with the most room and stays there, because prompt caches belong to
// one account and a 300K conversation that moves is read again from scratch.
//
// Roles follow from what the router already knows, nobody sets a number:
//   pool     accounts with agent slots (maxAgents) at the start of the chain share
//            the agents; the limit of a provider counts as the slots of its only account
//   next     everything behind the first step without slots takes over in chain order
//            once the pool is full. A plan there keeps its slots but waits for its turn,
//            so a slow plan belongs behind the faster steps.
//   reserve  the last step, if it has no slots: used last, never kept
// An account without slots next to a plan of the same provider is its pay-as-you-go
// key: an agent there returns to a plan as soon as a place is free.
// Without any slots in the chain all accounts form the pool and share evenly.

import { getProviderConnections, getSettings } from "@/lib/localDb";
import { getInFlightCount } from "@/lib/db/repos/usageRepo.js";
import { loadSpreadHomes, saveSpreadHomes } from "@/lib/db/repos/comboSpreadRepo.js";
import { getScheduleState } from "@/lib/accountSchedule/state.js";
import { resolveProviderId } from "@/shared/constants/providers.js";
import { getModelLockUntil } from "open-sse/services/accountFallback.js";
import { agentFingerprint, isDraining, sessionActivity } from "open-sse/services/liveSessions.js";
import { waitOrAbort } from "open-sse/services/rateLimitWait.js";
import { errorResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { getModelInfo } from "./model.js";
import * as log from "../utils/logger.js";

export const SPREAD = "spread";

const MINUTE_MS = 60 * 1000;
// Measured 2026-12-28: 93% of the pauses between two requests of an agent are shorter.
const HOLD_MS = 2 * MINUTE_MS;
// Until a conversation comes back once it may be a single prompt.
const FIRST_HOLD_MS = 30 * 1000;
const SAVE_EVERY_MS = 10 * 1000;
const CACHE_WARM_MS = 60 * MINUTE_MS;
const SHOW_IDLE_MS = 10 * MINUTE_MS;
// A cold start costs about 8 s more than a warm one, so waiting this long still pays off.
const HOME_WAIT_MS = 5000;
const BUSY_RETRY_MS = 250;
const BUSY_RETRY_MAX_MS = 1000;
const KEEP_TOKENS = 20000;
const CHARS_PER_TOKEN = 4;
const RUNNING_MESSAGES = 4;

const HEALTH_WINDOW_MS = 10 * MINUTE_MS;
const HEALTH_RESULTS = 20;
const HEALTH_MIN_RESULTS = 4;
const FAILING_SHARE = 0.4;
const SLOW_MS = 20 * 1000;
const SLOW_FACTOR = 2.5;

// Limits and missing credit count as well: an account that keeps refusing gets no new agents.
const ACCOUNT_FAULTS = new Set([401, 402, 403, 408, 429]);

const LIMIT_TTL_MS = 6 * 60 * MINUTE_MS;
const LIMIT_MARGIN = 0.95;
const CONTEXT_ERROR = /context[_ ](?:length|window)|maximum context|prompt is too long|input is too long/i;
const CONTEXT_MAX = /(?:maximum context length is|>)\s*(\d{4,})/i;

const POOL = "pool";
const NEXT = "next";
const RESERVE = "reserve";
const GROUP = { pool: 1, next: 2, unhealthy: 3, reserve: 4, full: 5, locked: 6 };

// On `global` because Next bundles this module more than once.
// homes: one entry per agent and combo, see settle().
if (!global._comboSpread) global._comboSpread = { homes: new Map(), starting: new Map(), results: new Map(), limits: new Map(), prunedAt: 0, restored: null, dirty: false, timer: null };
const state = global._comboSpread;

export function resetSpread() {
  if (state.timer) clearInterval(state.timer);
  Object.assign(state, { homes: new Map(), starting: new Map(), results: new Map(), limits: new Map(), prunedAt: 0, restored: null, dirty: false, timer: null });
}

const targetKey = (seat) => `${seat.provider}/${seat.modelId}`;

/** Store the homes. The old container of a deploy stops writing once it drains. */
export async function flushSpread() {
  if (!state.dirty || isDraining()) return;
  state.dirty = false;
  const homes = [...state.homes.values()].filter((home) => home.holds).map(({ inFlight, claims, ...home }) => home);
  await saveSpreadHomes(homes).catch((error) => log.warn("COMBO", `spread: homes not saved: ${error?.message || error}`));
}

function restore() {
  state.restored ??= loadSpreadHomes().then((homes) => {
    for (const home of homes) {
      if (home?.id && Date.now() - home.at < CACHE_WARM_MS && !state.homes.has(home.id)) state.homes.set(home.id, { ...home, inFlight: 0, claims: 0 });
    }
  }).catch((error) => log.warn("COMBO", `spread: homes not loaded: ${error?.message || error}`));
  if (!state.timer) {
    state.timer = setInterval(flushSpread, SAVE_EVERY_MS);
    state.timer.unref?.();
  }
  return state.restored;
}

function assignRoles(seats) {
  const hasSlots = seats.some((seat) => seat.max > 0);
  const lastStep = seats.at(-1)?.stepIndex ?? 0;
  const firstOpenStep = Math.min(...seats.filter((seat) => !(seat.max > 0)).map((seat) => seat.stepIndex));
  const known = new Set();
  for (const seat of seats) {
    const first = !seat.account || !known.has(seat.account);
    if (seat.account) known.add(seat.account);
    if (first && (!hasSlots || (seat.max > 0 && seat.stepIndex < firstOpenStep))) seat.role = POOL;
    else if (hasSlots && !(seat.max > 0) && seat.stepIndex === lastStep && lastStep > 0) seat.role = RESERVE;
    else seat.role = NEXT;
    seat.paid = !(seat.max > 0) && seats.some((other) => other.max > 0 && other.provider === seat.provider);
  }
  return seats;
}

const slotsOf = (connection) => Math.floor(Number(connection.providerSpecificData?.maxAgents)) || 0;

// A plan limit entered at the provider instead of at its only account means the same.
function providerSlots(limits, accounts, provider) {
  if (accounts.length !== 1 || slotsOf(accounts[0]) > 0) return 0;
  return Math.floor(Number(limits[provider]?.max)) || 0;
}

// One seat per step and account. A step without a known account (nested combo,
// provider without a key, model moved by a rewrite rule) stays one seat as it is.
async function buildSeats(steps) {
  const seats = [];
  const byProvider = new Map();
  const agentLimits = await getSettings().then((settings) => settings?.agentLimits || {}, () => ({}));
  const accountsOf = async (provider) => {
    if (!byProvider.has(provider)) byProvider.set(provider, await getProviderConnections({ provider, isActive: true }));
    return byProvider.get(provider);
  };
  for (const [stepIndex, step] of steps.entries()) {
    const chosen = step.accounts?.length > 0;
    const target = await getModelInfo(step.model, { literal: true });
    const routed = chosen ? target : await getModelInfo(step.model);
    const direct = target.provider && target.provider === routed.provider && target.model === routed.model;
    const base = { stepIndex, model: step.model, provider: routed.provider || null, modelId: routed.model || step.model, maxEffort: step.maxEffort };
    const accounts = direct ? await accountsOf(resolveProviderId(target.provider)) : [];
    const connections = accounts.filter((c) => !chosen || step.accounts.includes(c.id));
    const shared = providerSlots(agentLimits, accounts, resolveProviderId(target.provider));
    if (!connections.length) {
      if (!chosen) seats.push({ ...base, account: null, max: 0, connection: null });
      continue;
    }
    for (const connection of connections) {
      seats.push({ ...base, account: connection.id, max: slotsOf(connection) || shared, connection });
    }
  }
  seats.forEach((seat, order) => { seat.order = order; });
  return assignRoles(seats);
}

const isBusy = (home, now) => home.inFlight > 0
  || (home.holds && now - home.at < (home.requests > 1 ? HOLD_MS : FIRST_HOLD_MS));

const add = (map, key, n) => map.set(key, (map.get(key) || 0) + n);

/**
 * Agents per account right now, plus running requests that belong to none of them.
 * @returns {(account: string|null) => number}
 */
function countLoad(now, exceptId = null) {
  const latest = new Map();
  for (const home of state.homes.values()) {
    const agent = `${home.base}#${home.branch}`;
    if (!(latest.get(agent)?.at >= home.at)) latest.set(agent, home);
  }
  const agents = new Map();
  const running = new Map();
  for (const home of latest.values()) {
    if (!home.account) continue;
    add(running, home.account, home.inFlight);
    if (home.id !== exceptId && isBusy(home, now)) add(agents, home.account, Math.max(1, home.inFlight));
  }
  return (account) => (account
    ? (agents.get(account) || 0) + Math.max(0, getInFlightCount(account) - (running.get(account) || 0)) + (state.starting.get(account) || 0)
    : 0);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
}

function noteResult(account, ok, ms) {
  if (!account) return;
  const list = state.results.get(account) || [];
  list.push({ at: Date.now(), ok, ms });
  state.results.set(account, list.slice(-HEALTH_RESULTS));
}

function measure(accounts, now) {
  const out = new Map();
  for (const account of accounts) {
    const recent = (state.results.get(account) || []).filter((r) => now - r.at < HEALTH_WINDOW_MS);
    const good = recent.filter((r) => r.ok);
    out.set(account, {
      enough: recent.length >= HEALTH_MIN_RESULTS,
      failed: recent.length ? 1 - good.length / recent.length : 0,
      ms: good.length >= HEALTH_MIN_RESULTS ? median(good.map((r) => r.ms)) : null,
    });
  }
  return out;
}

/** "ok", "slow" or "failing" per account, from its own last minutes against the others. */
function healthOf(seats, now) {
  const measured = measure(new Set(seats.map((seat) => seat.account).filter(Boolean)), now);
  const health = new Map();
  for (const [account, own] of measured) {
    const others = [...measured].filter(([id, m]) => id !== account && m.ms !== null).map(([, m]) => m.ms);
    const slow = own.ms !== null && own.ms >= SLOW_MS && others.length > 0 && own.ms >= SLOW_FACTOR * Math.min(...others);
    health.set(account, own.enough && own.failed >= FAILING_SHARE ? "failing" : slow ? "slow" : "ok");
  }
  return health;
}

function lockedUntil(seat) {
  if (!seat.connection) return 0;
  const lock = Date.parse(getModelLockUntil(seat.connection, seat.modelId) || "") || 0;
  const schedule = getScheduleState(seat.connection);
  return schedule && !schedule.open ? Infinity : lock;
}

function fits(seat, tokens, now) {
  const limit = state.limits.get(targetKey(seat));
  if (!limit || !tokens) return true;
  if (now - limit.at > LIMIT_TTL_MS) {
    state.limits.delete(targetKey(seat));
    return true;
  }
  return tokens < limit.tokens * LIMIT_MARGIN;
}

/** A pay-as-you-go agent may go back: a plan of the pool or of its own provider has room. */
const planHasRoom = (ranked, home) => ranked.some(({ seat, group }) => group === GROUP.pool
  || (group === GROUP.next && seat.max > 0 && seat.provider === home.provider));

function rank(seats, { agentId, tokens, now }) {
  const health = healthOf(seats, now);
  const loadOf = countLoad(now, agentId);
  const fitting = seats.filter((seat) => fits(seat, tokens, now));
  return (fitting.length ? fitting : seats)
    .map((seat) => {
      const load = loadOf(seat.account);
      const group = lockedUntil(seat) > now ? GROUP.locked
        : seat.max > 0 && load >= seat.max ? GROUP.full
          : seat.role === RESERVE ? GROUP.reserve
            : seat.account && health.get(seat.account) !== "ok" ? GROUP.unhealthy
              : GROUP[seat.role];
      return { seat, group, load, share: seat.max > 0 ? (load + 1) / seat.max : load + 1 };
    })
    .sort((a, b) => {
      if (a.group !== b.group) return a.group - b.group;
      const byStep = a.seat.stepIndex - b.seat.stepIndex;
      const byRoom = a.share - b.share || a.load - b.load;
      return (a.group === GROUP.pool ? byRoom || byStep : byStep || byRoom) || a.seat.order - b.seat.order;
    });
}

/**
 * Which agent sends this request. Several can share a start (forks of one
 * conversation): an agent waits for its answer before it asks again, so a second
 * request at the same time comes from another one.
 */
function resolveAgent(combo, base, messages) {
  const family = [...state.homes.values()].filter((home) => home.combo === combo && home.base === base);
  const idle = family.filter((home) => home.inFlight === 0 && home.claims === 0);
  const known = idle.filter((home) => home.messages <= messages).sort((a, b) => b.messages - a.messages)[0]
    || (family.length === 1 ? idle[0] : null);
  if (known) return { id: known.id, branch: known.branch, home: known, parent: null };
  const branch = family.length ? Math.max(...family.map((home) => home.branch)) + 1 : 0;
  return { id: `${combo}|${base}#${branch}`, branch, home: null, parent: family.sort((a, b) => b.at - a.at)[0] || null };
}

// One account can serve several steps; another model there has no cache either.
const seatOn = (seats, account, isModel) => seats.find((seat) => seat.account === account && isModel(seat))
  || (account && seats.find((seat) => seat.account === account)) || null;

// A running conversation nobody seated yet: its cache may still be warm where the
// stored session was served last. The session speaks for all agents of a client,
// so a fresh agent ignores it.
function findWarmSeat(seats, messages, activity, now) {
  if (messages < RUNNING_MESSAGES) return null;
  const last = Object.entries(activity?.connections || {})
    .filter(([id, used]) => now - used.lastAt < CACHE_WARM_MS && seats.some((seat) => seat.account === id))
    .sort(([, a], [, b]) => b.lastAt - a.lastAt)[0];
  return last ? seatOn(seats, last[0], (seat) => seat.modelId === activity.model) : null;
}

/** Give the agent its home, or refresh it. `answered` counts a move. */
function settle(agent, seat, now, answered = false) {
  const prev = state.homes.get(agent.id);
  const served = `${seat.account}|${seat.model}`;
  const home = prev || { id: agent.id, combo: agent.combo, base: agent.base, branch: agent.branch, inFlight: 0, claims: 0, requests: 0, moves: 0, served: null, holds: false };
  if (answered && home.served && home.served !== served) home.moves += 1;
  if (answered) home.served = served;
  Object.assign(home, {
    account: seat.account, model: seat.model, at: now, holds: home.holds || agent.holds,
    messages: agent.messages, tokens: agent.tokens, client: agent.client, keyName: agent.keyName,
  });
  state.homes.set(agent.id, home);
  state.dirty = true;
  return home;
}

function prune(now) {
  if (now - state.prunedAt < MINUTE_MS) return;
  state.prunedAt = now;
  for (const [id, home] of state.homes) {
    if (home.inFlight === 0 && home.claims === 0 && now - home.at > (home.holds ? CACHE_WARM_MS : MINUTE_MS)) state.homes.delete(id);
  }
}

function countStart(account) {
  if (!account) return () => {};
  state.starting.set(account, (state.starting.get(account) || 0) + 1);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    const left = state.starting.get(account) - 1;
    if (left > 0) state.starting.set(account, left);
    else state.starting.delete(account);
  };
}

// Single prompts without tools (titles, summaries) are no agents: they use a
// free slot and give it back at once.
function isAgent(body, home) {
  if (Array.isArray(body?.tools) && body.tools.length > 0) return true;
  return (home?.requests || 0) > 0 && (body?.messages?.length || body?.input?.length || 0) > 2;
}

async function learnLimit(seat, response, tokens) {
  if (response.status !== 400 && response.status !== 413) return false;
  const text = await response.clone().text().catch(() => "");
  if (!CONTEXT_ERROR.test(text)) return false;
  const named = Number(text.match(CONTEXT_MAX)?.[1]) || Infinity;
  const limit = Math.min(named, tokens || Infinity, state.limits.get(targetKey(seat))?.tokens ?? Infinity);
  if (!Number.isFinite(limit)) return false;
  state.limits.set(targetKey(seat), { tokens: limit, at: Date.now() });
  log.info("COMBO", `spread: ${seat.model} takes less than ${Math.round(limit / 1000)}K tokens, larger agents skip it`);
  return true;
}

/**
 * Seat one request of a spread combo.
 * @param {string} combo
 * @param {Array} steps - active steps in chain order
 * @param {string|null} sessionId - see sessionKeyFor(); agents of one client session share it
 * @param {number} bytes - size of the request, when it has no user turn to measure
 * @returns {Promise<{ steps: Array, models: string[], wrap: Function, done: Function } | null>}
 *   steps in the order to try them, one account each; null when no step can run
 */
export async function planSpread({ combo, steps, body, sessionId = null, client = null, keyName = null, bytes = 0, signal = null, onWait = null }) {
  const [seats] = await Promise.all([buildSeats(steps), restore()]);
  if (!seats.length) return null;

  // No await from here to the commit: parallel agents must see each other's home.
  const now = Date.now();
  prune(now);
  const print = sessionId ? agentFingerprint(body) : null;
  const base = print ? `${sessionId}:${print.start}` : null;
  const known = base ? resolveAgent(combo, base, print.messages) : null;
  const tokens = Math.round((print?.chars ?? bytes) / CHARS_PER_TOKEN);
  const holds = isAgent(body, known?.home);
  const agent = known && { id: known.id, combo, base, branch: known.branch, holds, messages: print.messages, tokens, client, keyName };
  const ranked = rank(seats, { agentId: agent?.id, tokens, now });
  const best = ranked[0].group;

  // A fork reads the history of the agent it split off from, so that home is as good as its own.
  const origin = known?.home || known?.parent;
  let home = origin ? seatOn(seats, origin.account, (seat) => seat.model === origin.model) : null;
  const warm = home !== null && tokens >= KEEP_TOKENS && now - origin.at < CACHE_WARM_MS;
  if (!known?.home && !warm) home = null;
  let unlockMs = 0;
  if (home) {
    unlockMs = Math.max(0, lockedUntil(home) - now);
    const full = home.max > 0 && getInFlightCount(home.account) >= home.max;
    const leaves = !fits(home, tokens, now)
      || (home.role === RESERVE && best < GROUP.reserve)
      || (home.paid && planHasRoom(ranked, home))
      || (unlockMs > 0 && (!warm || unlockMs > HOME_WAIT_MS))
      || (full && !warm);
    if (leaves) home = null;
  }
  const stays = home !== null;
  if (!home && known && !origin) {
    const seat = findWarmSeat(seats, print.messages, sessionActivity(sessionId), now);
    const group = ranked.find((r) => r.seat === seat)?.group;
    if (group && group < GROUP.unhealthy && !seat.paid) home = seat;
  }

  const order = home ? [home, ...ranked.map((r) => r.seat).filter((seat) => seat !== home)] : ranked.map((r) => r.seat);
  const [first] = order;
  const entry = agent ? settle(agent, first, now) : null;
  // Taken from here on: the request itself starts later, after its translation.
  if (entry) entry.claims += 1;
  const started = holds && agent ? () => {} : countStart(first.account);
  log.info("COMBO", `spread "${combo}": ${stays ? "stays on" : "new home"} ${first.connection?.name || first.model} (${countLoad(now)(first.account)}${first.max ? `/${first.max}` : ""})`);

  const seatOf = new Map();
  const planned = order.map((seat) => {
    const step = { model: seat.model, ...(seat.account ? { accounts: [seat.account] } : {}), ...(seat.maxEffort ? { maxEffort: seat.maxEffort } : {}) };
    seatOf.set(step, seat);
    return step;
  });

  // Agents that leave a broken account together must not all pick the same next one:
  // of the accounts in this step, the emptiest that was not tried yet.
  const tried = new Set();
  const nextSeat = (listed) => {
    const open = ranked.filter((r) => r.seat.stepIndex === listed.stepIndex && !tried.has(r.seat));
    if (!open.length) return listed;
    const loadOf = countLoad(Date.now(), agent?.id);
    const group = Math.min(...open.map((r) => r.group));
    return open.filter((r) => r.group === group).sort((a, b) => loadOf(a.seat.account) - loadOf(b.seat.account))[0].seat;
  };

  const wrap = (run) => async (requestBody, model, options) => {
    const listed = seatOf.get(options.step);
    if (!listed) return run(requestBody, model, options);
    const seat = listed === first || options.waitForSlot ? listed : nextSeat(listed);
    if (seat !== first && agent) settle(agent, seat, Date.now());
    tried.add(seat);
    const patient = stays && warm && seat === first && !options.waitForSlot;
    let waited = 0;
    const pause = async (ms) => {
      waited += ms;
      onWait?.(ms);
      return waitOrAbort(ms, signal);
    };
    if (patient && unlockMs > 0 && !(await pause(unlockMs))) return errorResponse(499, "Client closed request");

    for (let delay = BUSY_RETRY_MS; ; delay = Math.min(delay * 2, BUSY_RETRY_MAX_MS)) {
      let busy = false;
      let sent = false;
      const startedAt = Date.now();
      const response = await run(requestBody, model, { ...options, ...(seat.account ? { accounts: [seat.account] } : {}), onSlotsFull: () => { busy = true; }, onAttemptStart: () => { sent = true; started(); if (entry) entry.inFlight += 1; }, onAttemptEnd: () => { if (entry) { entry.inFlight = Math.max(0, entry.inFlight - 1); entry.at = Date.now(); } } });
      if (response.ok) {
        noteResult(seat.account, true, Date.now() - startedAt);
        if (agent) settle(agent, seat, Date.now(), true).requests += 1;
        return response;
      }
      if (busy) {
        if (patient && waited + delay <= HOME_WAIT_MS) {
          if (!(await pause(delay))) return errorResponse(499, "Client closed request");
          continue;
        }
        options.onSlotsFull?.();
        return response;
      }
      if (sent && (response.status >= 500 || ACCOUNT_FAULTS.has(response.status))) noteResult(seat.account, false, Date.now() - startedAt);
      const tooLarge = await learnLimit(seat, response, tokens);
      // "Context too long" would make the client compact its history, although
      // another step can still take the conversation as it is.
      if (tooLarge && order.some((other) => other !== seat && fits(other, tokens, Date.now()))) {
        return errorResponse(HTTP_STATUS.SERVICE_UNAVAILABLE, `${seat.model} cannot take a conversation of this size`);
      }
      return response;
    }
  };

  const done = () => {
    started();
    if (entry) entry.claims = Math.max(0, entry.claims - 1);
  };
  return { steps: planned, models: planned.map((step) => step.model), wrap, done };
}

/** Accounts and agents of a spread combo for the dashboard. */
export async function describeSpread(combo, steps) {
  await restore();
  const now = Date.now();
  const seats = await buildSeats(steps);
  const health = healthOf(seats, now);
  const loadOf = countLoad(now);
  const shown = new Set();
  const accounts = seats.filter((seat) => seat.account && !shown.has(seat.account) && shown.add(seat.account)).map((seat) => {
    const running = loadOf(seat.account);
    const until = lockedUntil(seat);
    const kind = until > now ? "limited" : health.get(seat.account) !== "ok" ? health.get(seat.account) : seat.max > 0 && running >= seat.max ? "full" : "ready";
    return {
      id: seat.account,
      name: seat.connection.displayName || seat.connection.name || seat.connection.email || seat.account.slice(0, 8),
      role: seat.role,
      agents: running,
      max: seat.max || null,
      state: kind,
      until: Number.isFinite(until) && until > now ? new Date(until).toISOString() : null,
    };
  });
  const agents = [...state.homes.values()]
    .filter((home) => home.combo === combo && home.account && (home.inFlight > 0 || (home.holds && now - home.at < SHOW_IDLE_MS)))
    .map((home) => ({
      id: home.id,
      account: home.account,
      model: home.model,
      client: home.client,
      key: home.keyName,
      contextTokens: home.tokens,
      running: home.inFlight,
      holds: isBusy(home, now),
      lastSeenAt: home.at,
      moves: home.moves,
    }))
    .sort((a, b) => b.contextTokens - a.contextTokens);
  return { accounts, agents };
}
