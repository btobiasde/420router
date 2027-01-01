// Watches which models cost nothing right now and tells when that changes.
//
// Three public catalogs with live prices are read every hour. The first read of
// a source is the baseline and announces nothing. A model counts as "no longer
// free" after two complete reads without it, so one odd answer raises no alarm.

import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/lib/dataDir.js";
import { dedupeKeys } from "@/shared/services/limitEventModel.js";
import { recordEvents } from "@/shared/services/limitEventRecorder.js";

export const FREE_FILE = path.join(DATA_DIR, "free-models.json");
const FILE_VERSION = 1;
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const STARTUP_DELAY_MS = 90 * 1000;
const FETCH_TIMEOUT_MS = 30 * 1000;
const MISSES_UNTIL_ENDED = 2;
const KEEP_ENDED_MS = 30 * 24 * 60 * 60 * 1000;
// A catalog that suddenly lists nothing is broken, not paid.
const SUSPICIOUS_DROP = 3;
const DISCORD_LIMIT = 10;
const DISCORD_COLOR = 0x34e3a0;
const TAG = "FreeModels";

const isZero = (value) => value !== undefined && value !== null && value !== "" && Number(value) === 0;
const dayOf = (seconds) => (seconds > 0 ? new Date(seconds * 1000).toISOString().slice(0, 10) : null);

// Audio and image models list a token price of 0 and bill per piece, so only
// models that answer with plain text count.
const textOnly = (list) => Array.isArray(list) && list.length === 1 && list[0] === "text";

export function parseOpenRouter(body) {
  return (body?.data || [])
    .filter((m) => m?.id && !m.id.startsWith("~") && textOnly(m.architecture?.output_modalities))
    .filter((m) => isZero(m.pricing?.prompt) && isZero(m.pricing?.completion) && !(Number(m.pricing?.request) > 0))
    .map((m) => ({
      model: m.id,
      name: String(m.name || m.id).replace(/\s*\(free\)$/i, ""),
      context: m.context_length || null,
      output: m.top_provider?.max_completion_tokens || null,
      vision: (m.architecture?.input_modalities || []).includes("image"),
      reasoning: (m.supported_parameters || []).includes("reasoning"),
      tools: (m.supported_parameters || []).includes("tools"),
      releaseDate: dayOf(m.created),
      expiresAt: m.expiration_date || null,
    }));
}

export function parseOpenCode(body) {
  return (body?.data || [])
    .filter((m) => m?.id && m.type === "chat" && textOnly(m.modalities?.output))
    .filter((m) => isZero(m.cost?.text?.input?.price) && isZero(m.cost?.text?.output?.price))
    .map((m) => ({
      model: m.id,
      name: m.name || m.id,
      context: m.limit?.context || null,
      output: m.limit?.output || null,
      vision: (m.modalities?.input || []).some((type) => type.startsWith("image")),
      reasoning: m.capabilities?.reasoning?.supported === true,
      tools: m.capabilities?.tools?.supported === true,
      releaseDate: m.release_date || null,
      expiresAt: null,
    }));
}

export const SOURCES = [
  { id: "openrouter", name: "OpenRouter", prefix: "openrouter", needsAccount: true, url: "https://openrouter.ai/api/v1/models", parse: parseOpenRouter },
  { id: "opencode", name: "OpenCode Zen", prefix: "oc", needsAccount: false, url: "https://opencode.ai/zen/v1/models", parse: parseOpenCode },
  { id: "opencode-go", name: "OpenCode Go", prefix: "ocg", needsAccount: true, url: "https://opencode.ai/inference/go/v1/models", parse: parseOpenCode },
];

const emptyStore = () => ({ v: FILE_VERSION, sources: {}, models: {} });

if (!global._freeModels) global._freeModels = { store: null, running: null, timer: null };
const g = global._freeModels;

export function resetFreeModels() {
  if (g.timer) clearTimeout(g.timer);
  Object.assign(g, { store: null, running: null, timer: null });
}

export function readStore() {
  if (g.store) return g.store;
  try {
    const parsed = JSON.parse(fs.readFileSync(FREE_FILE, "utf8"));
    g.store = parsed?.v === FILE_VERSION ? parsed : emptyStore();
  } catch {
    g.store = emptyStore();
  }
  return g.store;
}

function writeStore(store) {
  g.store = store;
  fs.mkdirSync(path.dirname(FREE_FILE), { recursive: true });
  fs.writeFileSync(`${FREE_FILE}.tmp`, JSON.stringify(store), "utf8");
  fs.renameSync(`${FREE_FILE}.tmp`, FREE_FILE);
}

/**
 * Merge one successful read of a source. Pure.
 * @returns {{ store: object, added: object[], ended: object[] } | null} null when the read cannot be trusted
 */
export function applyRead(store, source, found, now = Date.now()) {
  const at = new Date(now).toISOString();
  const first = !store.sources[source.id]?.checkedAt;
  const before = Object.values(store.models).filter((m) => m.source === source.id && !m.endedAt);
  if (!found.length && before.length >= SUSPICIOUS_DROP) return null;

  const models = { ...store.models };
  const added = [];
  const ended = [];
  const seen = new Set();
  for (const item of found) {
    const id = `${source.prefix}/${item.model}`;
    seen.add(id);
    const known = models[id];
    const back = Boolean(known?.endedAt);
    models[id] = {
      ...known, ...item, id, source: source.id, missed: 0, endedAt: null,
      freeSince: !known || back ? (first ? null : at) : known.freeSince,
    };
    if (!first && (!known || back)) added.push(models[id]);
  }
  for (const model of before) {
    if (seen.has(model.id)) continue;
    const missed = (model.missed || 0) + 1;
    models[model.id] = { ...model, missed, endedAt: missed >= MISSES_UNTIL_ENDED ? at : null };
    if (missed >= MISSES_UNTIL_ENDED) ended.push(models[model.id]);
  }
  for (const [id, model] of Object.entries(models)) {
    if (model.endedAt && now - Date.parse(model.endedAt) > KEEP_ENDED_MS) delete models[id];
  }
  return { store: { ...store, sources: { ...store.sources, [source.id]: { checkedAt: at, error: null } }, models }, added, ended };
}

const sourceName = (id) => SOURCES.find((source) => source.id === id)?.name || id;

export function toEvent(model, type, now = Date.now()) {
  return {
    timestamp: new Date(now).toISOString(),
    type,
    provider: model.source,
    connectionId: model.id,
    accountName: model.id,
    title: type === "free_model_added" ? `${model.name} is free now` : `${model.name} is no longer free`,
    detail: { model: model.id, context: model.context },
    dedupe: dedupeKeys(`${type}:${model.id}`, now),
  };
}

export function discordPayload(events) {
  const lines = events.slice(0, DISCORD_LIMIT).map((event) => `**${event.title}**\n\`${event.detail.model}\` - ${sourceName(event.provider)}`);
  if (events.length > DISCORD_LIMIT) lines.push(`+${events.length - DISCORD_LIMIT} more`);
  return { embeds: [{ title: "Free models", description: lines.join("\n\n"), color: DISCORD_COLOR }], allowed_mentions: { parse: [] } };
}

async function announce(events) {
  const fresh = await recordEvents(events, TAG);
  if (!fresh.length) return;
  const { getSettings } = await import("@/lib/localDb");
  const settings = await getSettings();
  if (settings?.freeModelAlerts?.enabled !== true) return;
  const [{ webhooksOf }, { sendAlerts }] = await Promise.all([
    import("@/shared/services/resetAlertModel.js"),
    import("@/shared/services/discordWebhooks.js"),
  ]);
  const webhooks = webhooksOf(settings.claudeDiscordAlerts);
  if (webhooks.length) await sendAlerts(webhooks, [discordPayload(fresh)], TAG);
}

async function readSource(source) {
  const response = await fetch(source.url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body?.data) || !body.data.length) throw new Error("Empty catalog");
  return source.parse(body);
}

async function runCheck() {
  const reads = await Promise.allSettled(SOURCES.map(readSource));
  const events = [];
  let store = readStore();
  reads.forEach((read, index) => {
    const source = SOURCES[index];
    const merged = read.status === "fulfilled" ? applyRead(store, source, read.value) : null;
    if (!merged) {
      const error = read.status === "rejected" ? read.reason?.message || "Request failed" : "Catalog listed no free models";
      console.warn(`[${TAG}] ${source.id}: ${error}`);
      store = { ...store, sources: { ...store.sources, [source.id]: { ...store.sources[source.id], error: "Last check failed", failedAt: new Date().toISOString() } } };
      return;
    }
    store = merged.store;
    events.push(...merged.added.map((m) => toEvent(m, "free_model_added")), ...merged.ended.map((m) => toEvent(m, "free_model_ended")));
  });
  writeStore(store);
  if (events.length) await announce(events);
  return { changed: events.length };
}

/** One check at a time; a second caller gets the running one. */
export function checkFreeModels() {
  g.running ??= runCheck().finally(() => { g.running = null; });
  return g.running;
}

export function saveTestResult(id, result) {
  const store = readStore();
  if (!store.models[id]) return null;
  const test = { ok: result.ok === true, latencyMs: result.latencyMs ?? null, status: result.status ?? null, at: new Date().toISOString() };
  writeStore({ ...store, models: { ...store.models, [id]: { ...store.models[id], test } } });
  return test;
}

export function startFreeModelWatch() {
  if (g.timer || String(process.env.MODEL_CATALOG_SYNC || "").toLowerCase() === "off") return;
  const schedule = (delay) => {
    g.timer = setTimeout(async () => {
      // The old container of a deploy leaves the check to its successor.
      if (!globalThis.__liveSessions?.draining) {
        await checkFreeModels().catch((error) => console.warn(`[${TAG}] check failed: ${error?.message || error}`));
      }
      schedule(CHECK_INTERVAL_MS);
    }, delay);
    g.timer.unref?.();
  };
  const last = Math.max(0, ...Object.values(readStore().sources).map((source) => Date.parse(source.checkedAt) || 0));
  schedule(Math.max(STARTUP_DELAY_MS, last + CHECK_INTERVAL_MS - Date.now()));
}

const modelsOf = (combo) => (combo.steps?.length ? combo.steps.filter((step) => !step.off).map((step) => step.model) : combo.models || []);

/** Everything the page and the overview show. */
export function describeFreeModels({ combos = [], connections = [], settings = {} } = {}) {
  const store = readStore();
  const active = new Set(connections.filter((c) => c.isActive !== false).map((c) => c.provider));
  const usedIn = (id) => combos.filter((combo) => modelsOf(combo).includes(id)).map((combo) => combo.name);
  const all = Object.values(store.models).map(({ missed, ...model }) => {
    const source = SOURCES.find((entry) => entry.id === model.source);
    return { ...model, sourceName: sourceName(model.source), connected: Boolean(source) && (!source.needsAccount || active.has(source.id)), usedIn: usedIn(model.id) };
  });
  const byDate = (key) => (a, b) => String(b[key] || "").localeCompare(String(a[key] || "")) || String(b.releaseDate || "").localeCompare(String(a.releaseDate || "")) || a.id.localeCompare(b.id);
  return {
    models: all.filter((m) => !m.endedAt).sort(byDate("freeSince")),
    ended: all.filter((m) => m.endedAt).sort(byDate("endedAt")),
    sources: SOURCES.map((source) => ({
      id: source.id, name: source.name, connected: !source.needsAccount || active.has(source.id),
      checkedAt: store.sources[source.id]?.checkedAt || null, error: store.sources[source.id]?.error || null,
    })),
    alerts: { enabled: settings?.freeModelAlerts?.enabled === true },
  };
}
