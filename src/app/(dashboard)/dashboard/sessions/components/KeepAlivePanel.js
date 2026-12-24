"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button, Card, Dropdown, EmptyState, Input, Skeleton, StatTile, Toggle } from "@/shared/components/ui";
import { formatCompact, formatDateTime, formatInt, formatTime } from "@/shared/utils/format";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";
import { useNotificationStore } from "@/store/notificationStore";
import { fmtRelative } from "../../insights/format";

const POLL_MS = 30000;
const LOG_LIMIT = 15;
const KEEP_WARM_HOURS = [4, 12, 24];
const EMPTY_KEYS = [];

const KIND_LABEL = { ping: "Ping", manual: "Manual ping", return: "Return" };
const RESULT = {
  hit: { label: "refreshed", tone: "text-w-90" },
  miss: { label: "missed", tone: "text-warning" },
  error: { label: "error", tone: "text-danger" },
  skipped: { label: "skipped", tone: "text-muted" },
  warm: { label: "served from cache", tone: "text-w-90" },
  cold: { label: "cache was gone", tone: "text-warning" },
};

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

function settingsForm(settings) {
  return {
    idleMinutes: String(settings.idleMinutes),
    maxPings: String(settings.maxPings),
    minContextK: String(settings.minContextTokens / 1000),
    excludedKeyIds: [...(settings.excludedKeyIds || [])],
  };
}

function sameForm(a, b) {
  return a.idleMinutes === b.idleMinutes
    && a.maxPings === b.maxPings
    && a.minContextK === b.minContextK
    && JSON.stringify(a.excludedKeyIds) === JSON.stringify(b.excludedKeyIds);
}

function validateSettings(form, limits) {
  const errors = {};
  const idle = Number(form.idleMinutes);
  if (!form.idleMinutes.trim() || !Number.isInteger(idle)) errors.idleMinutes = "Enter a whole number.";
  else if (idle < limits.idleMinutes[0] || idle > limits.idleMinutes[1]) errors.idleMinutes = `Must be between ${limits.idleMinutes[0]} and ${limits.idleMinutes[1]}.`;
  const pings = Number(form.maxPings);
  if (!form.maxPings.trim() || !Number.isInteger(pings)) errors.maxPings = "Enter a whole number.";
  else if (pings < limits.maxPings[0] || pings > limits.maxPings[1]) errors.maxPings = `Must be between ${limits.maxPings[0]} and ${limits.maxPings[1]}.`;
  const k = Number(form.minContextK);
  const tokens = Math.round(k * 1000);
  if (!form.minContextK.trim() || !Number.isFinite(k)) errors.minContextK = "Enter a number.";
  else if (tokens < limits.minContextTokens[0] || tokens > limits.minContextTokens[1]) {
    errors.minContextK = `Must be between ${limits.minContextTokens[0] / 1000} and ${limits.minContextTokens[1] / 1000} thousand tokens.`;
  }
  return errors;
}

function pingsText(c) {
  if (c.keepWarmUntil) return `${formatInt(c.pingsDone)}, kept warm until ${formatTime(c.keepWarmUntil)}`;
  if (c.pingsAllowed == null) return formatInt(c.pingsDone);
  return `${formatInt(c.pingsDone)} of ${formatInt(c.pingsAllowed)}`;
}

export default function KeepAlivePanel({ keys: activeKeys = EMPTY_KEYS }) {
  const notifyError = useNotificationStore((s) => s.error);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(null);
  const [allKeys, setAllKeys] = useState(null);
  const latestRequest = useRef(0);
  const keys = allKeys ?? activeKeys;

  useEffect(() => {
    if (!expanded) return undefined;
    const controller = new AbortController();
    fetch("/api/keys", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (Array.isArray(json?.keys)) setAllKeys(json.keys); })
      .catch(() => {});
    return () => controller.abort();
  }, [expanded]);

  const load = useCallback(async () => {
    const id = ++latestRequest.current;
    try {
      const res = await fetch("/api/keepalive", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (id !== latestRequest.current) return;
      if (!res.ok || !json?.success) throw new Error("load failed");
      setStatus(json.data);
      setError("");
    } catch {
      if (id === latestRequest.current) setError("load failed");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useVisiblePolling(load, POLL_MS);

  const retry = () => {
    setError("");
    load();
  };

  const post = useCallback(async (body) => {
    try {
      const res = await fetch("/api/keepalive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error("request failed");
      const next = json.data?.status ?? json.data;
      if (next) setStatus(next);
      return json.data;
    } catch {
      notifyError("Something went wrong. Please try again.");
      return null;
    }
  }, [notifyError]);

  const run = useCallback(async (tag, body) => {
    setBusy(tag);
    const data = await post(body);
    setBusy(null);
    return data;
  }, [post]);

  const conversationAction = async (tag, body) => {
    const data = await run(tag, body);
    if (body.action === "ping" && data?.result?.result === "error") {
      notifyError(data.result.message || "The ping failed.");
    }
  };

  if (!status) {
    return (
      <Card title="Cache keep-alive" className="min-w-0">
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
            <span className="text-sm text-w-70">Cache keep-alive could not be loaded.</span>
            <Button size="sm" variant="secondary" onClick={retry}>Retry</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading cache keep-alive">
            <div className="flex items-center gap-3">
              <Skeleton className="h-4 w-7" />
              <Skeleton className="h-3 w-32" />
              <Skeleton className="ml-auto size-6" />
            </div>
            <div className="grid grid-cols-2 gap-px border border-w-10 bg-w-10 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex flex-col gap-2 bg-surface px-4 pb-4 pt-3">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-6 w-12" />
                </div>
              ))}
            </div>
            <Skeleton className="h-24 w-full" />
          </div>
        )}
      </Card>
    );
  }

  const settings = status.settings;
  const limits = status.limits;
  const stats = status.stats;
  const paused = status.paused;
  const conversations = status.conversations || [];
  const log = (status.log || []).slice(0, LOG_LIMIT);
  const baseline = settingsForm(settings);
  const shownForm = form ?? baseline;
  const errors = validateSettings(shownForm, limits);
  const dirty = Boolean(form && !sameForm(form, baseline));
  const valid = Object.keys(errors).length === 0;

  const updateForm = (patch) => {
    setForm({ ...shownForm, ...patch });
  };

  const toggleExcluded = (id) => {
    const current = shownForm.excludedKeyIds;
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    updateForm({ excludedKeyIds: next });
  };

  const save = async () => {
    if (!dirty || !valid) return;
    const data = await run("save", {
      action: "settings",
      settings: {
        enabled: settings.enabled,
        idleMinutes: Number(shownForm.idleMinutes),
        maxPings: Number(shownForm.maxPings),
        minContextTokens: Math.round(Number(shownForm.minContextK) * 1000),
        excludedKeyIds: shownForm.excludedKeyIds,
      },
    });
    if (data) setForm(null);
  };

  return (
    <Card title="Cache keep-alive" className="min-w-0">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Toggle
            checked={settings.enabled}
            onChange={(next) => run("enabled", { action: "settings", settings: { enabled: next } })}
            label="Keep caches warm"
            disabled={busy === "enabled"}
          />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs">
            {!settings.enabled ? (
              <span className="text-muted">Off</span>
            ) : paused ? (
              <>
                <span className="text-warning">Paused: {paused.reason}</span>
                <Button size="xs" variant="secondary" onClick={() => run("resume", { action: "resume" })} loading={busy === "resume"}>Resume</Button>
              </>
            ) : (
              <span className="text-w-70">{`${conversations.length} conversations kept warm, ${formatInt(stats.pings)} pings, ${formatInt(stats.hits)} refreshed`}</span>
            )}
          </div>
          <Button
            size="icon"
            variant="ghost"
            icon={expanded ? "keyboard_arrow_up" : "keyboard_arrow_down"}
            aria-label={expanded ? "Collapse cache keep-alive" : "Expand cache keep-alive"}
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="ml-auto"
          />
        </div>

        {expanded && (
          <div className="flex flex-col gap-5 border-t border-w-5 pt-4">
            <p className="max-w-3xl text-xs text-muted">
              Shortly before a cached conversation expires, the router repeats its last request so the cache stays warm. A ping costs one cache read of the context; it saves a full rewrite if the conversation continues.
            </p>

            <div className="flex flex-col gap-3">
              <span className="ui-kicker">Settings</span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Input
                  id="keepalive-idle-minutes"
                  type="number"
                  min={limits.idleMinutes[0]}
                  max={limits.idleMinutes[1]}
                  step={1}
                  label="Ping after idle minutes"
                  value={shownForm.idleMinutes}
                  onChange={(e) => updateForm({ idleMinutes: e.target.value })}
                  error={errors.idleMinutes}
                  hint="The cache lives 60 minutes. Values close to 60 risk a ping that arrives too late."
                  inputClassName="text-xs"
                />
                <Input
                  id="keepalive-max-pings"
                  type="number"
                  min={limits.maxPings[0]}
                  max={limits.maxPings[1]}
                  step={1}
                  label="Pings per pause"
                  value={shownForm.maxPings}
                  onChange={(e) => updateForm({ maxPings: e.target.value })}
                  error={errors.maxPings}
                  inputClassName="text-xs"
                />
                <Input
                  id="keepalive-min-context"
                  type="number"
                  min={limits.minContextTokens[0] / 1000}
                  max={limits.minContextTokens[1] / 1000}
                  step={1}
                  label="Minimum context (thousand tokens)"
                  value={shownForm.minContextK}
                  onChange={(e) => updateForm({ minContextK: e.target.value })}
                  error={errors.minContextK}
                  inputClassName="text-xs"
                />
              </div>
              <div className="flex flex-col gap-2">
                <span className="ui-kicker">Excluded keys</span>
                {keys.length ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {keys.map((k) => (
                      <Toggle
                        key={k.id}
                        checked={shownForm.excludedKeyIds.includes(k.id)}
                        onChange={() => toggleExcluded(k.id)}
                        label={k.name || "No key"}
                        size="sm"
                      />
                    ))}
                  </div>
                ) : (
                  <span className="text-[11px] text-muted">No API keys yet.</span>
                )}
              </div>
              <div>
                <Button size="sm" onClick={save} disabled={!dirty || !valid} loading={busy === "save"}>Save</Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="ui-kicker">Statistics</span>
              <div className="grid grid-cols-2 gap-px border border-w-10 bg-w-10 sm:grid-cols-4 lg:grid-cols-7">
                <StatTile label="Pings" value={formatInt(stats.pings)} className="min-w-0" />
                <StatTile label="Refreshed" value={formatInt(stats.hits)} className="min-w-0" />
                <StatTile label="Missed" value={<span className={stats.misses > 0 ? "text-warning" : undefined}>{formatInt(stats.misses)}</span>} className="min-w-0" />
                <StatTile label="Errors" value={formatInt(stats.errors)} className="min-w-0" />
                <StatTile label="Tokens read" value={<span title={formatInt(stats.readTokens)}>{formatCompact(stats.readTokens)}</span>} className="min-w-0" />
                <StatTile label="Returns served warm" value={formatInt(stats.returns)} className="min-w-0" />
                <StatTile label="Tokens saved" value={<span title={formatInt(stats.savedTokens)}>{formatCompact(stats.savedTokens)}</span>} className="min-w-0" />
              </div>
              <p className="text-[11px] text-muted">{`Counted since ${formatDateTime(stats.since)}. The numbers start again after a router restart.`}</p>
            </div>

            <div className="flex flex-col gap-2">
              <span className="ui-kicker">Warm conversations</span>
              {!conversations.length ? (
                <EmptyState
                  icon="schedule"
                  title="No warm conversations"
                  description="No conversation is kept warm right now. Conversations above the minimum context appear here after their next request."
                />
              ) : (
                <>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="ui-table min-w-[900px]">
                      <thead>
                        <tr>
                          <th>Key</th>
                          <th>Model</th>
                          <th className="text-right">Context</th>
                          <th>Last request</th>
                          <th>Warm until</th>
                          <th>Next ping</th>
                          <th>Pings</th>
                          <th>Last result</th>
                          <th><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {conversations.map((c) => (
                          <tr key={c.key}>
                            <td>
                              <div className="flex min-w-0 flex-col">
                                <span className="max-w-[180px] truncate text-xs font-medium text-w-90" title={c.key}>{c.apiKeyName || "No key"}</span>
                                {c.clientTool ? <span className="text-[11px] text-muted">{c.clientTool}</span> : null}
                              </div>
                            </td>
                            <td className="break-all font-mono text-[11px] text-w-70">{c.model || "-"}</td>
                            <td className="text-right tabular-nums" title={formatInt(c.contextTokens)}>{formatCompact(c.contextTokens)}</td>
                            <td className="whitespace-nowrap text-xs text-w-70" title={formatDateTime(c.lastRequestAt)}>{fmtRelative(iso(c.lastRequestAt))}</td>
                            <td className="whitespace-nowrap text-xs text-w-70" title={formatDateTime(c.warmUntil)}>{formatTime(c.warmUntil)}</td>
                            <td className="whitespace-nowrap text-xs text-w-70">{c.nextPingAt ? <span title={formatDateTime(c.nextPingAt)}>{formatTime(c.nextPingAt)}</span> : "-"}</td>
                            <td className="whitespace-nowrap text-xs text-w-70">{pingsText(c)}</td>
                            <td><ResultLabel result={c.lastPing?.result} message={c.lastPing?.message} /></td>
                            <td>
                              <ConversationMenu c={c} busy={busy} onAction={conversationAction} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ul className="flex flex-col divide-y divide-w-5 border border-w-10 md:hidden">
                    {conversations.map((c) => (
                      <li key={c.key} className="flex min-w-0 flex-col gap-2 px-3 py-3">
                        <div className="flex min-w-0 items-start gap-2">
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-xs font-medium text-w-90" title={c.key}>{c.apiKeyName || "No key"}</span>
                            <span className="truncate font-mono text-[11px] text-w-70">{c.model || "-"}</span>
                          </div>
                          <ResultLabel result={c.lastPing?.result} message={c.lastPing?.message} />
                          <ConversationMenu c={c} busy={busy} onAction={conversationAction} />
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-w-70">
                          <span title={formatInt(c.contextTokens)}>{formatCompact(c.contextTokens)} context</span>
                          <span title={formatDateTime(c.lastRequestAt)}>{fmtRelative(iso(c.lastRequestAt))}</span>
                          <span title={formatDateTime(c.warmUntil)}>warm until {formatTime(c.warmUntil)}</span>
                          <span title={c.nextPingAt ? formatDateTime(c.nextPingAt) : undefined}>next ping {c.nextPingAt ? formatTime(c.nextPingAt) : "-"}</span>
                          <span>{pingsText(c)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="ui-kicker">Recent activity</span>
              {!log.length ? (
                <p className="text-[11px] text-muted">No pings yet.</p>
              ) : (
                <div className="flex flex-col divide-y divide-w-5 border border-w-10">
                  {log.map((entry, i) => (
                    <LogRow key={`${entry.at}-${i}`} entry={entry} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function ResultLabel({ result, message }) {
  if (!result) return <span className="text-muted">-</span>;
  const r = RESULT[result] || { label: result, tone: "text-muted" };
  return (
    <span className={`whitespace-nowrap text-[11px] ${r.tone}`} title={result === "error" ? message || undefined : undefined}>
      {r.label}
    </span>
  );
}

function ConversationMenu({ c, busy, onAction }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const pending = typeof busy === "string" && busy.endsWith(`:${c.key}`);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (tag, body) => {
    setOpen(false);
    onAction(tag, body);
  };

  return (
    <span ref={rootRef} className="relative inline-flex">
      <Button
        size="icon"
        variant="ghost"
        icon="more_horiz"
        aria-label={`Actions for ${c.apiKeyName || "conversation"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        loading={pending}
        onClick={() => setOpen((v) => !v)}
      />
      <Dropdown open={open} align="right">
        <Dropdown.Item onClick={() => choose(`ping:${c.key}`, { action: "ping", key: c.key })}>
          Ping now
        </Dropdown.Item>
        {KEEP_WARM_HOURS.map((hours) => (
          <Dropdown.Item key={hours} onClick={() => choose(`warm:${c.key}`, { action: "keepWarm", key: c.key, hours })}>
            {`Keep warm for ${hours} hours`}
          </Dropdown.Item>
        ))}
        <Dropdown.Item danger={!c.stopped} onClick={() => choose(`stop:${c.key}`, { action: "stop", key: c.key, stopped: !c.stopped })}>
          {c.stopped ? "Allow pings" : "Stop pings"}
        </Dropdown.Item>
      </Dropdown>
    </span>
  );
}

function LogRow({ entry }) {
  const r = RESULT[entry.result] || { label: entry.result || "-", tone: "text-muted" };
  const awayMinutes = Math.max(1, Math.round((entry.awayMs || 0) / 60000));
  return (
    <div className="flex min-w-0 flex-col gap-1 px-3 py-2 sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2">
      <span className="whitespace-nowrap font-mono text-[11px] text-w-70" title={formatDateTime(entry.at)}>{formatTime(entry.at)}</span>
      <span className="whitespace-nowrap text-xs text-w-90">{KIND_LABEL[entry.kind] || entry.kind}</span>
      <span className="min-w-0 max-w-full truncate text-[11px] text-w-70" title={entry.key}>{entry.apiKeyName || "No key"}</span>
      <span className="min-w-0 break-all font-mono text-[11px] text-w-70">{entry.model || "-"}</span>
      <span className="whitespace-nowrap text-[11px] text-muted" title={formatInt(entry.contextTokens)}>{formatCompact(entry.contextTokens)}</span>
      <span className={`whitespace-nowrap text-[11px] ${r.tone}`} title={entry.result === "error" ? entry.message || undefined : undefined}>{r.label}</span>
      {entry.kind === "return" ? (
        <span className="text-[11px] text-muted">{`came back after ${awayMinutes} min, cache ${entry.result === "warm" ? "warm" : "cold"}`}</span>
      ) : null}
    </div>
  );
}

KeepAlivePanel.propTypes = { keys: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string, name: PropTypes.string })) };
ResultLabel.propTypes = { result: PropTypes.string, message: PropTypes.string };
ConversationMenu.propTypes = { c: PropTypes.object.isRequired, busy: PropTypes.string, onAction: PropTypes.func.isRequired };
LogRow.propTypes = { entry: PropTypes.object.isRequired };
