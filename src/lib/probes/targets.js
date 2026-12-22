// Which accounts a task probes, with which model and over which path.

import { getScheduleState } from "@/lib/accountSchedule/state.js";
import { getDefaultModel } from "open-sse/config/providerModels.js";
import { isOpenAICompatibleProvider } from "@/shared/constants/providers.js";

const OPENSCALE_FALLBACK_MODEL = "deepseek/deepseek-v4.1-flash";

export function baseUrlOf(connection) {
  const base = connection.providerSpecificData?.baseUrl || connection.baseUrl || "";
  return String(base || "").replace(/\/+$/, "");
}

const isOpenScaleUrl = (url) => /openscale\.(so|systems)/i.test(url);

// API-key accounts on an OpenAI-compatible chat endpoint are fetched directly,
// everything else goes through the router engine.
export function isDirectConnection(connection) {
  const base = baseUrlOf(connection);
  if (!connection.apiKey || !base) return false;
  if (connection.providerSpecificData?.apiType === "responses") return false;
  return isOpenAICompatibleProvider(connection.provider) || connection.provider === "openscale" || isOpenScaleUrl(base);
}

export function modelFor(task, connection) {
  return task.model
    || connection.defaultModel
    || connection.model
    || getDefaultModel(connection.provider)
    || (isOpenScaleUrl(baseUrlOf(connection)) ? OPENSCALE_FALLBACK_MODEL : null);
}

export function taskAccounts(task, connections) {
  return (connections || []).filter((c) => c && c.provider === task.provider && (!task.connectionId || c.id === task.connectionId));
}

export function probeTargets(task, connections) {
  return taskAccounts(task, connections).filter((c) => c.isActive !== false && getScheduleState(c)?.open !== false);
}

export function taskProblem(task, connections) {
  if (!connections.some((c) => c.provider === task.provider)) return "The provider has no account anymore";
  const accounts = taskAccounts(task, connections);
  if (!accounts.length) return "The selected account no longer exists";
  const active = accounts.filter((c) => c.isActive !== false);
  if (!active.length) return task.connectionId ? "The selected account is paused" : "All accounts are paused";
  if (active.some((c) => !modelFor(task, c))) return "No model set and an account has no default model";
  return null;
}
