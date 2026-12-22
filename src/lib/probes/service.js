// Task management behind the admin API: validation, the public task shape and
// the choices the form offers.

import { randomUUID } from "node:crypto";
import { getCustomModels, getProviderConnections, getProviderNodes } from "@/lib/localDb";
import { loadDisplayNames } from "@/lib/overview/names.js";
import { getDefaultModel, getModelsByProviderId, PROVIDER_ID_TO_ALIAS } from "open-sse/config/providerModels.js";
import { AI_PROVIDERS, FREE_PROVIDERS, isCustomEmbeddingProvider, resolveProviderId } from "@/shared/constants/providers.js";
import { ensureTaskStore } from "./tasks.js";
import { ensureProbeStore } from "./store.js";
import { isTaskRunning, startTaskRun } from "./runner.js";
import { taskAccounts, taskProblem } from "./targets.js";
import { MAX_CONCURRENT_TASK_RUNS, MAX_MODEL_LENGTH, MAX_NAME_LENGTH, PROBE_DEFAULTS, PROBE_LIMITS } from "./constants.js";

const REVISION_FIELDS = ["provider", "model", "prompt", "maxTokens"];

export class ProbeError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function canChat(providerId) {
  if (isCustomEmbeddingProvider(providerId) || FREE_PROVIDERS[providerId]?.noAuth) return false;
  const kinds = AI_PROVIDERS[providerId]?.serviceKinds;
  return !kinds || kinds.includes("llm");
}

export function describeTask(task, connections, names) {
  const last = Date.parse(task.lastRunAt || "");
  const next = Number.isFinite(last) ? last + task.intervalSec * 1000 : Date.now();
  return {
    id: task.id,
    name: task.name,
    enabled: task.enabled,
    provider: task.provider,
    providerName: names.provider(task.provider),
    connectionId: task.connectionId,
    accountName: task.connectionId ? names.account(task.connectionId) : null,
    model: task.model,
    prompt: task.prompt,
    maxTokens: task.maxTokens,
    intervalSec: task.intervalSec,
    timeoutSec: task.timeoutSec,
    lastRunAt: task.lastRunAt,
    nextRunAt: task.enabled ? new Date(next).toISOString() : null,
    running: isTaskRunning(task),
    accountCount: taskAccounts(task, connections).filter((c) => c.isActive !== false).length,
    problem: taskProblem(task, connections),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

async function described(task) {
  const names = await loadDisplayNames();
  return describeTask(task, names.connections, names);
}

function text(value, label, max) {
  if (typeof value !== "string" || !value.trim()) throw new ProbeError(`${label} is required`);
  if (value.trim().length > max) throw new ProbeError(`${label} must be at most ${max} characters`);
  return value.trim();
}

function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ProbeError(`${label} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

const optionalText = (value, label, max) => (value === null || value === "" ? null : text(value, label, max));

const RULES = {
  name: (v) => text(v, "Name", MAX_NAME_LENGTH),
  enabled: (v) => {
    if (typeof v !== "boolean") throw new ProbeError("Enabled must be true or false");
    return v;
  },
  provider: (v) => resolveProviderId(text(v, "Provider", MAX_MODEL_LENGTH)),
  connectionId: (v) => optionalText(v, "Account", MAX_MODEL_LENGTH),
  model: (v) => optionalText(v, "Model", MAX_MODEL_LENGTH),
  prompt: (v) => text(v, "Prompt", PROBE_LIMITS.maxPromptLength),
  maxTokens: (v) => integer(v, "Max tokens", PROBE_LIMITS.minTokens, PROBE_LIMITS.maxTokens),
  intervalSec: (v) => integer(v, "Interval in seconds", PROBE_LIMITS.minIntervalSec, PROBE_LIMITS.maxIntervalSec),
  timeoutSec: (v) => integer(v, "Timeout in seconds", PROBE_LIMITS.minTimeoutSec, PROBE_LIMITS.maxTimeoutSec),
};

// Validates the fields that were sent. Provider and account are only checked
// when they change, so a task with a vanished account can still be paused.
async function validate(input, current) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ProbeError("Invalid request body");
  const next = { ...current };
  for (const [field, rule] of Object.entries(RULES)) {
    if (input[field] !== undefined) next[field] = rule(input[field]);
  }
  for (const field of ["name", "provider", "prompt"]) {
    if (!next[field]) RULES[field](next[field]);
  }

  const providerChanged = next.provider !== current.provider;
  if (providerChanged || next.connectionId !== current.connectionId) {
    const accounts = canChat(next.provider) ? await getProviderConnections({ provider: next.provider }) : [];
    if (!accounts.length) throw new ProbeError("Unknown provider or no account that can chat");
    if (next.connectionId && !accounts.some((c) => c.id === next.connectionId)) {
      throw new ProbeError("Unknown account for this provider");
    }
  }
  return next;
}

async function loadTask(id) {
  const store = await ensureTaskStore();
  const task = store.get(id);
  if (!task) throw new ProbeError("Probe task not found", 404);
  return { store, task };
}

export async function createTask(input) {
  const task = await validate(input, { enabled: true, connectionId: null, model: null, ...PROBE_DEFAULTS });
  const store = await ensureTaskStore();
  if (store.list().length >= PROBE_LIMITS.maxTasks) throw new ProbeError(`At most ${PROBE_LIMITS.maxTasks} probe tasks are possible`);
  const now = new Date().toISOString();
  Object.assign(task, { id: randomUUID(), revision: 1, lastRunAt: null, createdAt: now, updatedAt: now });
  store.create(task);
  return described(task);
}

export async function updateTask(id, input) {
  const { task: current } = await loadTask(id);
  const next = await validate(input, current);
  const { store, task: fresh } = await loadTask(id);
  if (REVISION_FIELDS.some((f) => next[f] !== current[f])) next.revision = fresh.revision + 1;
  next.updatedAt = new Date().toISOString();
  store.update(next);
  return described(store.get(id));
}

export async function deleteTask(id) {
  const { store } = await loadTask(id);
  store.remove(id);
  const probes = await ensureProbeStore();
  while (probes.removeTaskRows(id) > 0) await new Promise((resolve) => setImmediate(resolve));
}

export async function runTaskNow(id) {
  const { store, task } = await loadTask(id);
  const run = startTaskRun(store, task);
  if (!run) throw new ProbeError("This task is already running", 409);
  return run;
}

export async function runEnabledTasks() {
  const store = await ensureTaskStore();
  const ids = store.list().filter((t) => t.enabled).map((t) => t.id);
  const rows = [];
  for (let i = 0; i < ids.length; i += MAX_CONCURRENT_TASK_RUNS) {
    const runs = ids.slice(i, i + MAX_CONCURRENT_TASK_RUNS).map((id) => {
      const task = store.get(id);
      return task ? startTaskRun(store, task) : null;
    });
    for (const batch of await Promise.all(runs.filter(Boolean))) rows.push(...batch);
  }
  return rows;
}

export async function getTaskOptions() {
  const [names, nodes, custom] = await Promise.all([loadDisplayNames(), getProviderNodes(), getCustomModels()]);
  const prefixes = new Map(nodes.map((n) => [n.id, n.prefix]));
  const byProvider = Map.groupBy(names.connections.filter((c) => canChat(c.provider)), (c) => c.provider);

  const providers = [...byProvider].map(([id, accounts]) => {
    const keys = [id, PROVIDER_ID_TO_ALIAS[id], prefixes.get(id)].filter(Boolean);
    const models = new Map();
    const add = (model, name) => { if (model && !models.has(model)) models.set(model, { id: model, name: name || model }); };
    for (const m of getModelsByProviderId(id)) {
      if ((m.kind || m.type || "llm") === "llm") add(m.id, m.name);
    }
    for (const m of custom) {
      if (keys.includes(m.providerAlias) && (m.type || "llm") === "llm") add(m.id, m.name);
    }
    for (const c of accounts) add(c.defaultModel);
    return {
      id,
      name: names.provider(id),
      accounts: accounts.map((c) => ({ id: c.id, name: names.account(c.id), active: c.isActive !== false })),
      models: [...models.values()],
      defaultModel: accounts.find((c) => c.defaultModel)?.defaultModel || getDefaultModel(id) || null,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  return { providers, defaults: { ...PROBE_DEFAULTS }, limits: { ...PROBE_LIMITS } };
}
