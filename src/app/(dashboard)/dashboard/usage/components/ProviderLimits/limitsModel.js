import { formatCompact } from "@/shared/utils/format";
import { formatSpan, providerRunway } from "@/shared/utils/runway.js";
import { formatCredit, formatResetWhen, getConnectionLabel, getRemainingPercentage } from "./utils";

const SHORT_DANGER_HOURS = 1;
const DANGER_HOURS = 6;
const WARNING_HOURS = 72;
const CREDIT_DANGER_HOURS = 24;
const CREDIT_WARNING_HOURS = 168;
const LOW_PERCENT = 30;
const EMPTY_PERCENT = 10;
const LIST_LINES = 3;
const DAY_HOURS = 24;

const NAMES = { "5h": "Session", session: "Session", rolling: "Session", weekly: "Weekly", monthly: "Monthly", daily: "Daily" };
const STATE_RANK = { spent: 0, ends: 1, lasts: 2, idle: 3, open: 4, unknown: 5, error: 6, loading: 7 };

const count = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0);
const clampPercent = (value) => Math.min(100, count(value));
const nameOf = (name) => NAMES[String(name || "").toLowerCase()] || String(name || "Limit");
const amount = (value) => (Math.abs(value) < 100 ? String(Math.round(value * 10) / 10) : formatCompact(value));
const timeOf = (iso) => { const at = Date.parse(iso || ""); return Number.isFinite(at) ? at : null; };

function toneOfRunway(runway, left) {
  if (!runway) return left < EMPTY_PERCENT ? "danger" : left < LOW_PERCENT ? "warning" : "ok";
  if (runway.state === "spent") return "danger";
  if (runway.state === "idle") return "muted";
  if (runway.state !== "ends") return "ok";
  if (runway.credit) return runway.hours < CREDIT_DANGER_HOURS ? "danger" : runway.hours < CREDIT_WARNING_HOURS ? "warning" : "ok";
  if (!runway.long) return runway.hours < SHORT_DANGER_HOURS ? "danger" : "warning";
  return runway.hours < DANGER_HOURS ? "danger" : runway.hours < WARNING_HOURS ? "warning" : "ok";
}

export function paceText(runway) {
  if (!runway) return null;
  if (runway.state === "spent") return "Used up";
  if (runway.state === "idle") return "Not in use";
  if (runway.state === "lasts") return "Lasts until the reset";
  return runway.state === "ends" ? `About ${formatSpan(runway.hours)} left` : null;
}

function claudeRows(raw) {
  const windows = raw.usageCapState?.windows || {};
  const caps = raw.usageCaps?.enabled === true ? raw.usageCaps : {};
  const order = { session: 0, weekly_all: 1, weekly_scoped: 2 };
  return [...raw.limits].sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3)).map((limit) => {
    const used = clampPercent(limit.percent);
    const scoped = limit.kind === "weekly_scoped";
    const family = limit.model?.name || "model";
    const capKey = limit.kind === "session" ? "session" : limit.kind === "weekly_all" ? "weekly" : null;
    const state = capKey ? windows[capKey] : null;
    const cap = capKey && Number(caps[capKey]) > 0 ? clampPercent(caps[capKey]) : null;
    const capped = state?.capped === true;
    return {
      key: `${limit.kind}-${limit.model?.id || limit.model?.name || ""}`,
      kind: "limit",
      name: limit.kind === "session" ? "Session" : scoped ? `Weekly ${family}` : limit.kind === "weekly_all" ? "Weekly" : nameOf(limit.kind),
      scoped,
      left: 100 - used,
      leftText: `${Math.round(100 - used)}%`,
      usedText: `${Math.round(used)}%`,
      resetAt: limit.resetsAt || null,
      runway: limit.runway || null,
      tone: capped ? "danger" : toneOfRunway(limit.runway, 100 - used),
      pace: capped ? "Stopped by your cap" : paceText(limit.runway),
      stopAt: cap === null ? null : 100 - cap,
      note: cap !== null ? `Your cap stops it at ${Math.round(cap)}% used` : scoped && typeof limit.shareOfWeekly?.allowance === "number" ? `Up to ${Math.round(limit.shareOfWeekly.allowance)}% of the weekly limit` : null,
      blocked: capped || (!scoped && limit.runway?.state === "spent"),
      quota: null,
    };
  });
}

function quotaRow(quota, index) {
  const base = { key: `${quota.modelKey || quota.name}-${index}`, scoped: quota.runway?.scoped === true, resetAt: quota.resetAt || null, runway: quota.runway || null, stopAt: null, note: null, blocked: false, quota };
  if (quota.emptyMessage === "Live") {
    const total = count(quota.total);
    const busy = count(quota.used);
    const free = Math.max(0, total - busy);
    return { ...base, kind: "agents", name: "Agents free", left: total ? clampPercent((100 * free) / total) : 0, leftText: `${free} of ${total}`, usedText: `${busy} running`, tone: free ? "ok" : "warning", pace: free ? null : "All busy", free, total };
  }
  if (quota.isCreditBalance === true) {
    const runway = quota.runway || null;
    const empty = count(quota.total) === 0;
    return { ...base, kind: "credit", name: "Balance", left: null, leftText: formatCredit({ amount: count(quota.total), currency: quota.currency || "USD" }), usedText: runway?.perHour > 0 ? `${formatCredit({ amount: runway.perHour * DAY_HOURS, currency: quota.currency || "USD" })} a day` : null, tone: empty ? "danger" : runway ? toneOfRunway(runway) : "ok", pace: paceText(runway), blocked: empty };
  }
  if (quota.unlimited === true) return { ...base, kind: "unlimited", name: nameOf(quota.name), left: null, leftText: "Unlimited", usedText: Number(quota.used) > 0 ? amount(Number(quota.used)) : null, tone: "ok", pace: null };
  const left = clampPercent(getRemainingPercentage(quota));
  const used = count(quota.used);
  const total = count(quota.total);
  const plainPercent = total === 100 && !quota.unit;
  return {
    ...base,
    kind: "limit",
    name: nameOf(quota.name),
    left,
    leftText: left > 0 && left < 1 ? "<1%" : `${Math.round(left)}%`,
    usedText: plainPercent || !total ? `${Math.round(100 - left)}%` : `${amount(used)} of ${amount(total)}${quota.unit ? ` ${quota.unit}` : ""}`,
    tone: toneOfRunway(quota.runway, left),
    pace: paceText(quota.runway),
    expires: quota.recurring === false,
    neverExpires: quota.neverExpires === true,
    detailUrl: quota.detailUrl || null,
    blocked: quota.runway ? quota.runway.state === "spent" && quota.runway.scoped !== true : false,
  };
}

export function rowsOf(provider, entry, quotas) {
  if (provider === "claude" && entry?.raw?.limits?.length) return claudeRows(entry.raw);
  return (quotas || []).filter((quota) => quota && quota.name !== "error").map(quotaRow);
}

function tightestRow(rows) {
  const rank = (row) => (row.blocked ? -1 : row.runway?.state === "ends" ? row.runway.hours : Number.MAX_SAFE_INTEGER);
  const limits = rows.filter((row) => row.kind === "limit" && !row.scoped);
  const pool = limits.length ? limits : rows.filter((row) => row.kind === "credit").concat(rows.filter((row) => row.kind !== "credit"));
  return limits.length ? [...pool].sort((a, b) => rank(a) - rank(b) || a.left - b.left)[0] : pool[0] || null;
}

export function buildAccount(conn, { entry, quotas, hidden = [], loading = false, error = null }, now = Date.now()) {
  const all = rowsOf(conn.provider, entry, entry?.quotas);
  const rows = rowsOf(conn.provider, entry, quotas);
  const blocking = all.filter((row) => row.blocked);
  const resets = blocking.map((row) => timeOf(row.resetAt)).filter((at) => at !== null && at > now);
  return {
    conn,
    id: conn.id,
    name: getConnectionLabel(conn) || "Account",
    plan: entry?.raw?.plan || entry?.plan || null,
    rows,
    hidden,
    resetCredits: entry?.raw?.resetCredits || null,
    loading: loading && !entry,
    refreshing: loading,
    error: error || (!rows.length && !hidden.length ? entry?.message || null : null),
    message: rows.length ? entry?.message || null : null,
    blocked: blocking.length > 0,
    backAt: blocking.length && resets.length === blocking.length ? new Date(Math.max(...resets)).toISOString() : null,
    tight: tightestRow(rows),
    runways: all.map((row) => row.runway).filter(Boolean),
  };
}

function openState(agents, some) {
  const free = agents.reduce((sum, row) => sum + row.free, 0);
  const total = agents.reduce((sum, row) => sum + row.total, 0);
  return { state: "open", tone: free ? "ok" : "warning", status: free ? "Ready" : "All agents busy", detail: some || `${free} of ${total} agents free` };
}

function providerState(accounts, now) {
  if (accounts.every((account) => account.loading)) return { state: "loading", tone: "muted", status: "Loading" };
  const known = accounts.filter((account) => account.rows.length || account.hidden.length || account.runways.length);
  if (!known.length) return accounts.some((account) => account.loading) ? { state: "loading", tone: "muted", status: "Loading" } : { state: "error", tone: "muted", status: accounts.some((account) => account.error) ? "Could not load" : "No limit reported" };
  const blocked = known.filter((account) => account.blocked);
  const some = blocked.length ? `${blocked.length} of ${accounts.length} accounts used up` : null;
  if (blocked.length === accounts.length) {
    const backs = blocked.map((account) => timeOf(account.backAt)).filter((at) => at !== null);
    const backAt = backs.length ? new Date(Math.min(...backs)).toISOString() : null;
    const when = formatResetWhen(backAt, now);
    return { state: "spent", tone: "danger", status: "Used up", detail: when ? `back ${when}` : null, backAt };
  }
  const agents = known.flatMap((account) => account.rows.filter((row) => row.kind === "agents"));
  if (known.some((account) => !account.blocked && !account.runways.length && account.rows.some((row) => row.kind === "agents"))) return openState(agents, some);
  const runway = providerRunway(known.map((account) => ({ runways: account.runways })), now);
  if (runway.state === "ends") {
    const until = formatResetWhen(runway.endsAt, now);
    return { state: "ends", tone: toneOfRunway({ ...runway, long: true }), status: `About ${formatSpan(runway.hours)} left`, detail: some || (until ? `until ${until}` : null), hours: runway.hours, endsAt: runway.endsAt };
  }
  if (runway.state === "lasts") return { state: "lasts", tone: "ok", status: "Lasts until the reset", detail: some || (formatResetWhen(runway.resetAt, now) ? `resets ${formatResetWhen(runway.resetAt, now)}` : null) };
  if (runway.state === "idle") return { state: "idle", tone: "muted", status: "Not in use", detail: some };
  if (agents.length) return openState(agents, some);
  return { state: "unknown", tone: some ? "warning" : "muted", status: some ? "Partly used up" : "No limit reported", detail: some };
}

export function buildProvider({ provider, label, accounts }, now = Date.now()) {
  const pooled = providerRunway(accounts.map((account) => ({ runways: account.runways })), now);
  return { provider, label, accounts, runway: pooled, detail: null, hours: null, endsAt: null, backAt: null, ...providerState(accounts, now) };
}

export const sortProviders = (providers) => [...providers].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || (a.hours ?? Infinity) - (b.hours ?? Infinity) || a.label.localeCompare(b.label));

export function listLines(provider) {
  if (provider.accounts.length > 1) {
    const ready = provider.accounts.filter((account) => account.tight);
    return { lines: ready.slice(0, LIST_LINES).map((account) => ({ ...account.tight, key: account.id, label: account.name, sub: account.tight.name })), more: Math.max(0, ready.length - LIST_LINES), unit: "account" };
  }
  const rows = provider.accounts[0]?.rows || [];
  const main = rows.filter((row) => !row.scoped && row.kind !== "agents");
  const pool = main.length ? main : rows;
  const picked = new Set([...pool].sort((a, b) => Number(b.blocked) - Number(a.blocked) || (a.runway?.hours ?? Infinity) - (b.runway?.hours ?? Infinity) || (a.left ?? 100) - (b.left ?? 100)).slice(0, LIST_LINES));
  return { lines: pool.filter((row) => picked.has(row)).map((row) => ({ ...row, label: row.name, sub: null })), more: pool.length - picked.size, unit: "limit" };
}

export function overallStatus(providers, now = Date.now()) {
  const spent = providers.filter((provider) => provider.state === "spent");
  const next = providers.filter((provider) => provider.state === "ends").sort((a, b) => a.hours - b.hours)[0] || null;
  const refills = providers.flatMap((provider) => provider.accounts.flatMap((account) => (account.blocked && account.backAt ? [{ at: account.backAt, provider, account }] : [])));
  const refill = refills.filter((entry) => timeOf(entry.at) > now).sort((a, b) => timeOf(a.at) - timeOf(b.at))[0] || null;
  return { loading: providers.some((provider) => provider.state === "loading"), total: providers.length, ready: providers.length - spent.length, spent, next, refill };
}
