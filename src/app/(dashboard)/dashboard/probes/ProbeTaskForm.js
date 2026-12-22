"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, ConfirmModal, Drawer, Input, Select, Skeleton } from "@/shared/components/ui";
import { OAUTH_PROVIDERS } from "@/shared/constants/providers";
import { cn } from "@/shared/utils/cn";
import { requestJson } from "./requestJson";
import {
  ALL,
  CUSTOM_INTERVAL,
  CUSTOM_MODEL,
  DEFAULT_MODEL,
  INTERVAL_PRESETS,
  draftFromTask,
  draftIntervalSec,
  draftToPayload,
  estimateUsage,
  fmtInt,
  intervalText,
  startsNewSeries,
  validateDraft,
} from "./probeHelpers";

const SEARCH_THRESHOLD = 10;
const UNCAPPED_OUTPUT_PROVIDERS = ["codex", "grok-cli"];
const TITLES = { create: "New probe task", edit: "Edit probe task", duplicate: "Duplicate probe task" };

function SearchableSelect({ id, searchLabel, options, value, pinned = [], ...props }) {
  const [query, setQuery] = useState("");
  const searchable = options.length > SEARCH_THRESHOLD;
  const needle = searchable ? query.trim().toLowerCase() : "";
  const shown = needle
    ? options.filter((o) => o.value === value || pinned.includes(o.value) || o.label.toLowerCase().includes(needle))
    : options;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Select id={id} options={shown} value={value} {...props} />
      {searchable ? (
        <Input
          id={`${id}-search`}
          aria-label={searchLabel}
          icon="search"
          placeholder={searchLabel}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
        />
      ) : null}
    </div>
  );
}

function withCurrent(options, value, label) {
  return !value || options.some((o) => o.value === value) ? options : [...options, { value, label }];
}

function Estimate({ draft, provider }) {
  const subscription = Boolean(OAUTH_PROVIDERS[draft.provider]);
  const uncapped = UNCAPPED_OUTPUT_PROVIDERS.includes(draft.provider);
  const accounts = !provider ? 0 : draft.connectionId === ALL ? provider.accounts.filter((a) => a.active).length : 1;
  const estimate = provider
    ? estimateUsage({ intervalSec: draftIntervalSec(draft), maxTokens: Number(draft.maxTokens), accounts, subscription })
    : null;
  return (
    <div className={cn("flex flex-col gap-1 border p-3 text-[12px]", estimate?.warning ? "border-warning/30 bg-warning-soft" : "border-w-10 bg-well")} aria-live="polite">
      <span className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Estimated consumption</span>
      {estimate ? (
        <>
          <span className="text-foreground">{fmtInt(estimate.runsPerDay)} runs per day x {fmtInt(estimate.accounts)} {estimate.accounts === 1 ? "account" : "accounts"} = {fmtInt(estimate.requestsPerDay)} requests</span>
          {uncapped ? (
            <span className="text-warning">{provider.name} ignores the output limit, so a run can use more than {fmtInt(Number(draft.maxTokens))} tokens.</span>
          ) : (
            <>
              <span className="text-foreground">Up to {fmtInt(estimate.tokensPerDay)} output tokens per day</span>
              <span className="text-muted">Upper limit: assumes every run uses the maximum output. Input tokens are not included.</span>
            </>
          )}
          {estimate.warning ? (
            <span className="text-warning">
              {subscription ? "This can use a notable part of the subscription quota." : "This can use a notable amount of quota or credit."} Consider a longer interval or fewer output tokens.
            </span>
          ) : null}
        </>
      ) : (
        <span className="text-muted">Choose a provider, interval and maximum output tokens.</span>
      )}
    </div>
  );
}

function Fields({ mode, task, options, taskCount, onDirty, onSaved, onCancel }) {
  const editing = mode === "edit";
  const [initial] = useState(() => {
    const draft = draftFromTask(task, options.defaults, mode);
    const provider = options.providers.find((p) => p.id === draft.provider);
    if (draft.modelChoice !== DEFAULT_MODEL && !provider?.models.some((m) => m.id === draft.modelChoice)) {
      return { ...draft, modelChoice: CUSTOM_MODEL, customModel: draft.modelChoice };
    }
    return draft;
  });
  const [draft, setDraft] = useState(initial);
  const [advanced, setAdvanced] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState("");

  const limits = options.limits || {};
  const errors = validateDraft(draft, limits);
  const shown = (field) => (submitted || touched[field] ? errors[field] : "");
  const provider = options.providers.find((p) => p.id === draft.provider);
  const full = !editing && limits.maxTasks && taskCount >= limits.maxTasks;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const set = (patch, field) => {
    setDraft((d) => ({ ...d, ...patch }));
    if (field) setTouched((t) => ({ ...t, [field]: true }));
  };

  const providerOptions = withCurrent(
    options.providers.map((p) => ({ value: p.id, label: p.name })),
    draft.provider,
    `${task?.providerName || draft.provider} (unavailable)`
  );
  const accountOptions = withCurrent(
    [
      { value: ALL, label: "All active accounts" },
      ...(provider?.accounts || []).map((a) => ({ value: a.id, label: a.active ? a.name : `${a.name} (inactive)` })),
    ],
    draft.connectionId,
    `${task?.accountName || "Unknown account"} (unavailable)`
  );
  const modelOptions = [
    { value: DEFAULT_MODEL, label: "Default model" },
    { value: CUSTOM_MODEL, label: "Type a model ID" },
    ...(provider?.models || []).map((m) => ({ value: m.id, label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id })),
  ];
  const intervalOptions = [
    ...INTERVAL_PRESETS
      .filter((s) => !(limits.minIntervalSec > s) && !(limits.maxIntervalSec < s))
      .map((s) => ({ value: String(s), label: intervalText(s) })),
    { value: CUSTOM_INTERVAL, label: "Custom" },
  ];

  async function submit(event) {
    event.preventDefault();
    setSubmitted(true);
    setServerError("");
    if (Object.keys(errors).length) {
      if (errors.prompt || errors.maxTokens || errors.timeoutSec) setAdvanced(true);
      return;
    }
    setSaving(true);
    try {
      const payload = draftToPayload(draft);
      await requestJson(editing ? `/api/probes/tasks/${encodeURIComponent(task.id)}` : "/api/probes/tasks", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? payload : { ...payload, enabled: true }),
      }, "Failed to save the task");
      onSaved(editing ? "Task saved" : "Task created");
    } catch (e) {
      setServerError(e.message);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <Input
        id="probe-name"
        label="Name"
        required
        value={draft.name}
        onChange={(e) => set({ name: e.target.value }, "name")}
        error={shown("name")}
        aria-invalid={Boolean(shown("name"))}
      />
      <SearchableSelect
        id="probe-provider"
        label="Provider"
        searchLabel="Search providers"
        required
        options={providerOptions}
        value={draft.provider}
        placeholder="Choose a provider"
        error={shown("provider")}
        onChange={(e) => {
          if (e.target.value !== draft.provider) set({ provider: e.target.value, connectionId: ALL, modelChoice: DEFAULT_MODEL, customModel: "" }, "provider");
        }}
      />
      <Select
        id="probe-account"
        label="Account"
        options={accountOptions}
        value={draft.connectionId}
        disabled={!draft.provider}
        onChange={(e) => set({ connectionId: e.target.value })}
      />
      <SearchableSelect
        id="probe-model"
        label="Model"
        searchLabel="Search models"
        options={modelOptions}
        value={draft.modelChoice}
        pinned={[DEFAULT_MODEL, CUSTOM_MODEL]}
        disabled={!draft.provider}
        onChange={(e) => set({ modelChoice: e.target.value })}
      />
      {draft.modelChoice === CUSTOM_MODEL ? (
        <Input
          id="probe-custom-model"
          label="Model ID"
          value={draft.customModel}
          onChange={(e) => set({ customModel: e.target.value }, "customModel")}
          error={shown("customModel")}
          aria-invalid={Boolean(shown("customModel"))}
        />
      ) : null}
      <Select
        id="probe-interval"
        label="Interval"
        options={intervalOptions}
        value={draft.intervalChoice}
        error={draft.intervalChoice === CUSTOM_INTERVAL ? "" : shown("interval")}
        onChange={(e) => set({ intervalChoice: e.target.value }, "interval")}
      />
      {draft.intervalChoice === CUSTOM_INTERVAL ? (
        <Input
          id="probe-custom-minutes"
          label="Interval in minutes"
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          value={draft.customMinutes}
          onChange={(e) => set({ customMinutes: e.target.value }, "interval")}
          error={shown("interval")}
          aria-invalid={Boolean(shown("interval"))}
        />
      ) : null}

      <button
        type="button"
        aria-expanded={advanced}
        aria-controls="probe-advanced"
        onClick={() => setAdvanced((v) => !v)}
        className="flex items-center gap-1.5 self-start font-mono text-[11px] uppercase tracking-[0.02em] text-label hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
      >
        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">{advanced ? "expand_less" : "expand_more"}</span>
        Advanced
      </button>
      {advanced ? (
        <div id="probe-advanced" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="probe-prompt" className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Prompt</label>
            <textarea
              id="probe-prompt"
              rows={4}
              value={draft.prompt}
              onChange={(e) => set({ prompt: e.target.value }, "prompt")}
              aria-invalid={Boolean(shown("prompt"))}
              className={cn(
                "w-full resize-y rounded-none border border-w-10 bg-well px-2.5 py-1.5 text-[13px] text-foreground hover:border-w-16 focus:border-w-40 focus:outline-none",
                shown("prompt") && "border-danger"
              )}
            />
            {shown("prompt") ? <p className="text-[11px] text-danger">{shown("prompt")}</p> : null}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              id="probe-max-tokens"
              label="Max output tokens"
              type="number"
              inputMode="numeric"
              min={limits.minTokens}
              max={limits.maxTokens}
              value={draft.maxTokens}
              onChange={(e) => set({ maxTokens: e.target.value }, "maxTokens")}
              error={shown("maxTokens")}
              aria-invalid={Boolean(shown("maxTokens"))}
            />
            <Input
              id="probe-timeout"
              label="Timeout in seconds"
              type="number"
              inputMode="numeric"
              min={limits.minTimeoutSec}
              max={limits.maxTimeoutSec}
              value={draft.timeoutSec}
              onChange={(e) => set({ timeoutSec: e.target.value }, "timeoutSec")}
              error={shown("timeoutSec")}
              aria-invalid={Boolean(shown("timeoutSec"))}
            />
          </div>
        </div>
      ) : null}

      {editing && startsNewSeries(draft, task) ? (
        <p className="text-[12px] text-warning">Changing prompt, max tokens or model starts a new measurement series.</p>
      ) : null}
      <Estimate draft={draft} provider={provider} />
      {full ? <p className="text-[12px] text-warning">The limit of {limits.maxTasks} tasks is reached.</p> : null}
      {serverError ? <p role="alert" className="border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">{serverError}</p> : null}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" loading={saving} disabled={Boolean(full)}>{editing ? "Save" : "Create"}</Button>
      </div>
    </form>
  );
}

export default function ProbeTaskForm({ isOpen, mode, task, taskCount, onClose, onSaved }) {
  const [options, setOptions] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      const json = await requestJson("/api/probes/tasks/options", { cache: "no-store" }, "Failed to load providers");
      const data = json.data || json;
      setOptions({ ...data, providers: data.providers || [] });
      setLoadError("");
    } catch (e) {
      setLoadError(e.message);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!isOpen || !dirty) return undefined;
    const guard = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [isOpen, dirty]);

  const requestClose = () => {
    if (dirty) setConfirming(true);
    else onClose();
  };

  return (
    <>
      <Drawer isOpen={isOpen} onClose={requestClose} title={TITLES[mode]} width="lg">
        {options ? (
          <Fields mode={mode} task={task} options={options} taskCount={taskCount} onDirty={setDirty} onSaved={onSaved} onCancel={requestClose} />
        ) : loadError ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-[13px] text-danger">{loadError}</p>
            <Button variant="secondary" size="sm" onClick={load}>Retry</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3" role="status" aria-label="Loading form">
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-8 w-full" />)}
          </div>
        )}
      </Drawer>
      <ConfirmModal
        isOpen={isOpen && confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); onClose(); }}
        title="Discard changes?"
        message="Your changes to this task are not saved."
        confirmText="Discard"
        cancelText="Keep editing"
      />
    </>
  );
}
