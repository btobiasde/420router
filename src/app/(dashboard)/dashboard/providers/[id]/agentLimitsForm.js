export const MIN_AGENTS = 1;
export const MAX_AGENTS = 1000;
export const LIMIT_ERROR = `Whole number from ${MIN_AGENTS} to ${MAX_AGENTS}, or empty`;

export const EMPTY_EDITS = Object.freeze({ models: Object.freeze({}) });

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const toText = (value) => (typeof value === "number" ? String(value) : "");

export function parseLimit(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { valid: true, value: null };
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || value < MIN_AGENTS || value > MAX_AGENTS) return { valid: false, value: null };
  return { valid: true, value };
}

export function buildForm(server, edits) {
  const saved = server?.models || {};
  const ids = Object.keys(saved).sort((a, b) => a.localeCompare(b));
  for (const id of Object.keys(edits.models)) {
    if (!has(saved, id)) ids.push(id);
  }
  return {
    max: edits.max ?? toText(server?.max),
    models: ids
      .filter((id) => edits.models[id] !== null)
      .map((id) => ({ id, value: has(edits.models, id) ? edits.models[id] : toText(saved[id]) })),
  };
}

export function editMax(server, edits, value) {
  const next = { ...edits, max: value };
  if (value === toText(server?.max)) delete next.max;
  return next;
}

export function editModel(server, edits, id, value) {
  const saved = server?.models || {};
  const models = { ...edits.models, [id]: value };
  if (has(saved, id) && value === toText(saved[id])) delete models[id];
  return { ...edits, models };
}

export function removeModel(server, edits, id) {
  const models = { ...edits.models, [id]: null };
  if (!has(server?.models || {}, id)) delete models[id];
  return { ...edits, models };
}

export function toPayload(form) {
  const max = parseLimit(form.max);
  let valid = max.valid;
  const models = [];
  for (const row of form.models) {
    const limit = parseLimit(row.value);
    if (!limit.valid) valid = false;
    else if (limit.value !== null) models.push([row.id, limit.value]);
  }
  return { valid, payload: { max: max.value, models: Object.fromEntries(models) } };
}

export function isDirty(server, form) {
  const { valid, payload } = toPayload(form);
  if (!valid) return true;
  const saved = server?.models || {};
  const ids = Object.keys(payload.models);
  return payload.max !== (server?.max ?? null)
    || ids.length !== Object.keys(saved).length
    || ids.some((id) => payload.models[id] !== saved[id]);
}

export function runningLabel(running, max) {
  const count = running || 0;
  return typeof max === "number" ? `${count} of ${max} running` : `${count} running`;
}

export function buildModelOptions(models) {
  const options = new Map();
  for (const model of models) {
    if (model?.id && !options.has(model.id)) options.set(model.id, { id: model.id, name: model.name || model.id });
  }
  return [...options.values()];
}

export function resolveModelId(input, options, prefixes) {
  const id = String(input ?? "").trim();
  if (options.some((option) => option.id === id)) return id;
  const prefix = prefixes.find((item) => item && id.startsWith(`${item}/`));
  return prefix ? id.slice(prefix.length + 1) : id;
}
