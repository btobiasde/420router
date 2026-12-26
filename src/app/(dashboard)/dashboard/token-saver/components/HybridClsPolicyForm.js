"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Select, Toggle } from "@/shared/components/ui";
import {
  ADVANCED_FIELDS,
  FIELD_GROUPS,
  MODE_OPTIONS,
  draftToPolicy,
  policyToDraft,
  validateDraft,
} from "./hybridClsModel";

export default function HybridClsPolicyForm({ connectionId, draft, defaults, dirty, saving, saveError, onChange, onDiscard, onSave }) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const errors = validateDraft(draft);
  const invalid = Object.keys(errors).length > 0;
  const showAdvanced = advancedOpen || ADVANCED_FIELDS.some((name) => errors[name]);
  const modeHint = MODE_OPTIONS.find((option) => option.value === draft.mode)?.hint;

  const set = (name, value) => onChange({ ...draft, [name]: value });

  const submit = (event) => {
    event.preventDefault();
    if (invalid || saving || !dirty) return;
    onSave({ enabled: draft.enabled, policy: draftToPolicy(draft) });
  };

  const renderField = (field) => {
    const id = `hybrid-cls-${connectionId}-${field.name}`;
    if (field.options) {
      return (
        <Select
          key={field.name}
          id={id}
          label={field.label}
          hint={field.hint}
          options={field.options}
          value={draft[field.name]}
          onChange={(e) => set(field.name, e.target.value)}
          disabled={saving}
        />
      );
    }
    return (
      <Input
        key={field.name}
        id={id}
        label={field.label}
        hint={field.hint}
        error={errors[field.name]}
        aria-invalid={errors[field.name] ? true : undefined}
        inputMode="numeric"
        autoComplete="off"
        value={draft[field.name]}
        onChange={(e) => set(field.name, e.target.value)}
        disabled={saving}
        inputClassName="font-mono tabular-nums"
      />
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-foreground">Use Hybrid CLS for this connection</p>
          <p className="text-[12px] text-muted">
            Saving while on checks the service and binds the connection to the model it reports, which is also added to the model catalog. While off, the connection stays available with standard KV.
          </p>
        </div>
        <Toggle
          aria-label="Use Hybrid CLS for this connection"
          checked={draft.enabled}
          disabled={saving}
          onChange={(value) => set("enabled", value)}
        />
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-3 border-t border-w-10 pt-4 sm:grid-cols-3">
        <Select
          id={`hybrid-cls-${connectionId}-mode`}
          label="Mode"
          hint={modeHint}
          options={MODE_OPTIONS.map(({ value, label }) => ({ value, label }))}
          value={draft.mode}
          onChange={(e) => set("mode", e.target.value)}
          disabled={saving}
        />
      </div>

      {FIELD_GROUPS.filter((group) => !group.advanced).map((group) => (
        <div key={group.id} role="group" aria-label={group.title} className="flex min-w-0 flex-col gap-2 border-t border-w-10 pt-4">
          <span className="ui-kicker">{group.title}</span>
          <div className="grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-3">{group.fields.map(renderField)}</div>
        </div>
      ))}

      {FIELD_GROUPS.filter((group) => group.advanced).map((group) => (
        <div key={group.id} className="flex min-w-0 flex-col gap-3 border-t border-w-10 pt-4">
          <button
            type="button"
            aria-expanded={showAdvanced}
            aria-controls="hybrid-cls-advanced"
            onClick={() => setAdvancedOpen(!showAdvanced)}
            className="ui-kicker flex items-center gap-1 self-start focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
          >
            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">{showAdvanced ? "expand_less" : "expand_more"}</span>
            {group.title}
          </button>
          <div id="hybrid-cls-advanced" hidden={!showAdvanced}>
            <div className="grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-3">{group.fields.map(renderField)}</div>
            <Toggle
              size="sm"
              className="mt-3"
              label="Incremental updates"
              description="Extend a cached session with new context instead of rebuilding it. Off by default."
              checked={draft.incremental}
              disabled={saving}
              onChange={(value) => set("incremental", value)}
            />
          </div>
        </div>
      ))}

      {saveError && (
        <p className="border border-danger/30 bg-danger-soft p-3 text-[13px] text-danger" role="alert">{saveError}</p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-w-10 pt-4">
        <Button type="submit" size="sm" loading={saving} disabled={invalid || saving || !dirty}>
          {saving ? "Saving" : "Save settings"}
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={saving || !dirty} onClick={onDiscard}>
          Discard changes
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => onChange({ ...draft, ...policyToDraft(defaults), incremental: Boolean(defaults.incremental) })}>
          Fill in defaults
        </Button>
        <span className="text-[12px] text-muted" role="status">
          {invalid ? "Fix the marked fields to save." : dirty ? "Unsaved changes" : ""}
        </span>
      </div>
    </form>
  );
}

HybridClsPolicyForm.propTypes = {
  connectionId: PropTypes.string.isRequired,
  draft: PropTypes.object.isRequired,
  defaults: PropTypes.object.isRequired,
  dirty: PropTypes.bool.isRequired,
  saving: PropTypes.bool.isRequired,
  saveError: PropTypes.string,
  onChange: PropTypes.func.isRequired,
  onDiscard: PropTypes.func.isRequired,
  onSave: PropTypes.func.isRequired,
};
