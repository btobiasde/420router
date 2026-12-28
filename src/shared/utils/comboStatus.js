import { resolveProviderId } from "@/shared/constants/providers";

const LOCK_ALL = "__all";
const DAY_MS = 24 * 60 * 60 * 1000;

export const STATE_DOT = { ready: "bg-success", full: "bg-warning", limited: "bg-danger", off: "bg-w-24", missing: "bg-danger" };

function splitModel(model) {
  const text = String(model || "");
  const slash = text.indexOf("/");
  if (slash < 1) return null;
  return { prefix: text.slice(0, slash), id: text.slice(slash + 1).replace(/\([^()]*\)$/, "") };
}

export function formatUntil(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.getTime() - Date.now() < DAY_MS ? time : `${date.toLocaleDateString([], { day: "2-digit", month: "2-digit" })} ${time}`;
}

export function accountsForModel(model, status) {
  const parts = splitModel(model);
  if (!parts || !status) return [];
  const provider = status.prefixes?.[parts.prefix] || resolveProviderId(parts.prefix);
  return (status.accounts || [])
    .filter((account) => account.provider === provider)
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
}

export function accountState(account, model) {
  if (!account.active) return { kind: "off", label: "off" };
  const until = account.locks?.[splitModel(model)?.id] || account.locks?.[LOCK_ALL];
  if (until) return { kind: "limited", label: `limit until ${formatUntil(until)}`, until };
  if (account.max > 0) return { kind: account.running >= account.max ? "full" : "ready", label: `${account.running}/${account.max} slots` };
  return { kind: "ready", label: account.running > 0 ? `${account.running} running` : "ready" };
}

export function stepState(step, status) {
  if (step.off) return { kind: "off", label: "Step is off" };
  if (!status || !splitModel(step.model)) return null;
  const all = accountsForModel(step.model, status);
  const chosen = step.accounts?.length ? all.filter((account) => step.accounts.includes(account.id)) : all;
  if (!chosen.length) return step.accounts?.length ? { kind: "missing", label: "Chosen account no longer exists" } : null;
  const states = chosen.map((account) => ({ ...accountState(account, step.model), name: account.name }));
  const kind = ["ready", "full", "limited", "off"].find((name) => states.some((state) => state.kind === name));
  return { kind, label: states.map((state) => `${state.name}: ${state.label}`).join(", ") };
}

export function stepAccountLabel(step, status) {
  if (!step.accounts?.length) return "";
  const names = (status?.accounts || []).filter((account) => step.accounts.includes(account.id)).map((account) => account.name);
  if (!names.length) return status ? "no account" : "";
  return names.length > 1 ? `${names.length} accounts` : names[0];
}

export function stepRule(step, status) {
  if (step.accounts?.length) return "";
  const target = status?.rules?.[step.model];
  return typeof target === "string" && target !== step.model ? target : "";
}
