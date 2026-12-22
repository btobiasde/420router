"use client";

import { useId, useState } from "react";
import { Button, SegmentedControl, Select } from "@/shared/components/ui";
import {
  PERIOD_OPTIONS,
  SCOPE_OPTIONS,
  barColor,
  describeLimits,
  formatUsd,
  modelLabel,
  nextRuleKey,
  pctOf,
  providerLabel,
  resetIn,
  validateDraft,
} from "./format.js";

const fieldClass = "w-full h-8 px-2.5 text-[13px] text-foreground bg-well border border-w-10 focus:outline-none focus:border-w-40";

const RESTRICTION_OPTIONS = [
  { value: "none", label: "None" },
  { value: "block", label: "Block selected" },
  { value: "allow", label: "Only allow selected" },
];

function ChipSelector({ title, kind, selected, options, onToggle, catalog, disabled }) {
  const [query, setQuery] = useState("");
  const selectedSet = new Set(selected);
  const selectedOptions = selected.map((id) => {
    const found = options.find((option) => option.id === id);
    if (found) return found;
    return {
      id,
      label: kind === "providers" ? providerLabel(id, catalog) : modelLabel(id, catalog),
      cost: 0,
    };
  });
  const available = options.filter((option) => !selectedSet.has(option.id));
  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? available.filter((option) => `${option.label} ${option.id}`.toLowerCase().includes(trimmed))
    : available;
  const shown = trimmed ? filtered.slice(0, 40) : filtered.slice(0, 12);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-muted">{title}</span>
        {selected.length ? <span className="text-[11px] text-muted">{selected.length} selected</span> : null}
      </div>
      {selectedOptions.length ? (
        <div className="flex flex-wrap gap-1.5">
          {selectedOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              disabled={disabled}
              onClick={() => onToggle(option.id)}
              aria-label={`Remove ${option.label}`}
              className="inline-flex items-center gap-1 h-6 px-2 border border-w-24 bg-w-10 text-[11px] text-foreground hover:border-danger/40 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:opacity-50"
            >
              <span className="truncate max-w-[180px]">{option.label}</span>
              <span className="material-symbols-outlined text-[13px] text-muted">close</span>
            </button>
          ))}
        </div>
      ) : null}
      {kind === "models" ? (
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search models..."
          aria-label="Search models"
          className={fieldClass}
        />
      ) : null}
      {shown.length ? (
        <div className="flex flex-wrap gap-1.5">
          {shown.map((option) => (
            <button
              key={option.id}
              type="button"
              disabled={disabled}
              onClick={() => onToggle(option.id)}
              className="inline-flex items-center gap-1.5 h-6 px-2 border border-w-10 bg-well text-[11px] text-muted hover:text-foreground hover:bg-surface-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:opacity-50"
            >
              <span className="truncate max-w-[200px]">{option.label}</span>
              {option.cost > 0 ? (
                <span className="font-mono text-[10px] text-faint">{formatUsd(option.cost)}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-muted">
          {trimmed ? "No matching options." : kind === "models" ? "No models in the catalog yet." : "No providers available."}
        </p>
      )}
      {!trimmed && available.length > shown.length && kind === "models" ? (
        <p className="text-[11px] text-muted">Showing top usage. Type to search all models.</p>
      ) : null}
    </div>
  );
}

export default function LimitEditor({ draft, onChange, catalog, snapshot, disabled = false }) {
  const listBase = useId().replace(/:/g, "");
  const rules = draft?.rules || [];
  const validation = validateDraft(draft);
  const savedRules = snapshot?.rules || [];
  const providers = catalog?.providers || [];
  const models = catalog?.models || [];

  const providerOptions = providers.map((item) => ({
    id: item.id,
    label: item.label || item.id,
    cost: item.cost || 0,
  }));
  const modelOptions = models.map((item) => ({
    id: item.id || item.model,
    label: item.model || item.id,
    sublabel: item.providerLabel || item.provider || "",
    cost: item.cost || 0,
  }));

  function updateRule(key, patch) {
    onChange({
      ...draft,
      rules: rules.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)),
    });
  }

  function removeRule(key) {
    onChange({ ...draft, rules: rules.filter((rule) => rule.key !== key) });
  }

  function addRule(preset = {}) {
    onChange({
      ...draft,
      rules: [
        ...rules,
        { key: nextRuleKey(), scope: "all", target: "", amount: "", period: "month", ...preset },
      ],
    });
  }

  function findSavedRule(rule) {
    const period = rule.period;
    if (rule.scope === "all") {
      return savedRules.find((item) => item.scope === "all" && item.period === period) || null;
    }
    const target = String(rule.target || "").trim();
    if (!target) return null;
    const normalized = rule.scope === "provider" ? target.toLowerCase() : target;
    return (
      savedRules.find(
        (item) =>
          item.scope === rule.scope &&
          (item.target || "") === normalized &&
          item.period === period
      ) || null
    );
  }

  function setRestrictionMode(mode) {
    const next = { ...draft, restrictionMode: mode };
    if (mode === "none") {
      next.blocked = { providers: [], models: [] };
      next.allowOnly = { providers: [], models: [] };
    } else if (mode === "block") {
      next.allowOnly = { providers: [], models: [] };
    } else {
      next.blocked = { providers: [], models: [] };
    }
    onChange(next);
  }

  function toggleRestriction(kind, id) {
    const mode = draft.restrictionMode;
    if (mode === "none") return;
    if (mode === "allow") {
      const list = draft.allowOnly?.[kind] || [];
      const nextList = list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
      onChange({ ...draft, allowOnly: { ...draft.allowOnly, [kind]: nextList } });
    } else {
      const list = draft.blocked?.[kind] || [];
      const nextList = list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
      onChange({ ...draft, blocked: { ...draft.blocked, [kind]: nextList } });
    }
  }

  const restrictionMode = draft.restrictionMode || "none";
  const activeRestriction =
    restrictionMode === "allow"
      ? draft.allowOnly || { providers: [], models: [] }
      : draft.blocked || { providers: [], models: [] };

  return (
    <div className="flex flex-col gap-3">
      <p
        aria-live="polite"
        className="text-[12px] leading-relaxed text-foreground bg-surface-2 border border-w-10 px-2.5 py-2"
      >
        {describeLimits(draft, catalog)}
      </p>

      <div className="flex flex-col gap-2">
        {rules.map((rule, index) => {
          const saved = findSavedRule(rule);
          const error = validation.ruleErrors[index];
          const listId = `${listBase}-${rule.key}`;
          const targetOptions = rule.scope === "provider" ? providerOptions : modelOptions;
          const currentAmount = Number(rule.amount);
          const usageAmount = Number.isFinite(currentAmount) && currentAmount > 0
            ? currentAmount
            : (saved?.amount || 0);
          const usagePct = saved ? pctOf(saved.used, usageAmount) : 0;
          return (
            <div key={rule.key} className="flex flex-col gap-1.5 border border-w-10 bg-well p-3">
              <div className="flex flex-wrap items-start gap-2">
                <Select
                  aria-label="Limit scope"
                  value={rule.scope}
                  disabled={disabled}
                  onChange={(event) => updateRule(rule.key, { scope: event.target.value, target: "" })}
                  options={SCOPE_OPTIONS}
                  className="w-full sm:w-36"
                />

                {rule.scope === "provider" ? (
                  <div className="min-w-[12rem] flex-1">
                    <Select
                      aria-label="Provider target"
                      value={rule.target}
                      disabled={disabled}
                      onChange={(event) => updateRule(rule.key, { target: event.target.value })}
                      placeholder="Choose a provider"
                      options={[
                        ...(rule.target && !providerOptions.some((option) => option.id === rule.target)
                          ? [{ value: rule.target, label: rule.target }]
                          : []),
                        ...providerOptions.map((option) => ({
                          value: option.id,
                          label: `${option.label}${option.cost > 0 ? ` - ${formatUsd(option.cost)} this month` : ""}`,
                        })),
                      ]}
                    />
                  </div>
                ) : null}

                {rule.scope === "model" ? (
                  <div className="min-w-[12rem] flex-1">
                    <input
                      aria-label="Model target"
                      list={listId}
                      value={rule.target}
                      disabled={disabled}
                      onChange={(event) => updateRule(rule.key, { target: event.target.value })}
                      placeholder="Type to search models"
                      className={fieldClass}
                    />
                    <datalist id={listId}>
                      {targetOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {`${option.label}${option.sublabel ? ` - ${option.sublabel}` : ""}${option.cost > 0 ? ` - ${formatUsd(option.cost)} this month` : ""}`}
                        </option>
                      ))}
                    </datalist>
                  </div>
                ) : null}

                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative w-28">
                    <span className="absolute inset-y-0 left-2 flex items-center text-[13px] text-muted">$</span>
                    <input
                      aria-label="Limit amount"
                      inputMode="decimal"
                      value={rule.amount}
                      disabled={disabled}
                      onChange={(event) => updateRule(rule.key, { amount: event.target.value })}
                      placeholder="0.00"
                      className={`${fieldClass} pl-5`}
                    />
                  </div>
                  <SegmentedControl
                    size="sm"
                    options={PERIOD_OPTIONS}
                    value={rule.period}
                    onChange={(period) => updateRule(rule.key, { period })}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon="close"
                    aria-label="Remove limit"
                    disabled={disabled}
                    onClick={() => removeRule(rule.key)}
                  />
                </div>
              </div>

              {saved ? (
                <div className="flex flex-wrap items-center gap-2 pl-0.5">
                  <div className="h-1.5 w-32 bg-surface-2 overflow-hidden">
                    <div
                      className={`h-full ${barColor(usagePct)}`}
                      style={{ width: `${usagePct}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-mono text-muted">
                    {formatUsd(saved.used)} / {formatUsd(usageAmount || saved.amount)} {rule.period}
                  </span>
                  <span className="text-[11px] text-muted">{resetIn(saved.resetsAt)}</span>
                </div>
              ) : null}

              {error ? <p className="text-[11px] text-danger">{error}</p> : null}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          icon="add"
          disabled={disabled}
          onClick={() => addRule({ scope: "all", target: "", amount: "", period: "month" })}
        >
          Add limit
        </Button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => addRule({ scope: "all", target: "", amount: "5", period: "day" })}
          className="h-7 px-2 border border-w-10 text-[12px] text-muted hover:text-foreground hover:bg-surface-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:opacity-50"
        >
          $5 / day
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => addRule({ scope: "all", target: "", amount: "50", period: "month" })}
          className="h-7 px-2 border border-w-10 text-[12px] text-muted hover:text-foreground hover:bg-surface-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:opacity-50"
        >
          $50 / month
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => addRule({ scope: "provider", target: "", amount: "", period: "month" })}
          className="h-7 px-2 border border-w-10 text-[12px] text-muted hover:text-foreground hover:bg-surface-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:opacity-50"
        >
          Per provider...
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => addRule({ scope: "model", target: "", amount: "", period: "month" })}
          className="h-7 px-2 border border-w-10 text-[12px] text-muted hover:text-foreground hover:bg-surface-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal disabled:opacity-50"
        >
          Per model...
        </button>
      </div>

      <div className="flex flex-col gap-2 border-t border-w-10 pt-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[12px] font-medium text-foreground">Restrictions</p>
            <p className="text-[11px] text-muted">
              {restrictionMode === "block"
                ? "Requests to selected providers or models are rejected. Everything else is allowed."
                : restrictionMode === "allow"
                  ? "Only selected providers or models are allowed. Everything else is rejected."
                  : "No providers or models are blocked."}
            </p>
          </div>
          <SegmentedControl
            size="sm"
            options={RESTRICTION_OPTIONS}
            value={restrictionMode}
            onChange={setRestrictionMode}
          />
        </div>

        {restrictionMode !== "none" ? (
          <div className="flex flex-col gap-3">
            <ChipSelector
              title="Providers"
              kind="providers"
              selected={activeRestriction.providers || []}
              options={providerOptions}
              onToggle={(id) => toggleRestriction("providers", id)}
              catalog={catalog}
              disabled={disabled}
            />
            <ChipSelector
              title="Models"
              kind="models"
              selected={activeRestriction.models || []}
              options={modelOptions}
              onToggle={(id) => toggleRestriction("models", id)}
              catalog={catalog}
              disabled={disabled}
            />
          </div>
        ) : null}
      </div>

      {validation.errors.map((message) => (
        <p key={message} className="text-[11px] text-danger">{message}</p>
      ))}
    </div>
  );
}
