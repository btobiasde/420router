"use client";

import { useState, useEffect } from "react";
import Modal from "./Modal";
import Input from "./Input";
import Button from "./Button";
import ModelSelectModal from "./ModelSelectModal";
import ComboStepItem from "./ComboStepItem";
import Select from "./Select";
import { EFFORT_CAPS } from "@/lib/combos/steps.js";

const VALID_NAME_REGEX = /^[a-zA-Z0-9_.\-]+$/;

const EFFORT_OPTIONS = [{ value: "", label: "No limit" }, ...EFFORT_CAPS.map((level) => ({ value: level, label: `Up to ${level}` }))];

let keyCount = 0;
const nextKey = () => `step-${++keyCount}`;

export default function ComboFormModal({ isOpen, combo, onClose, onSave, activeProviders, kindFilter = null, forcePrefix = "", title, status = null, spreads = false }) {
  // Strip prefix when editing existing combo so user only edits suffix
  const initialName = combo?.name
    ? (forcePrefix && combo.name.startsWith(forcePrefix) ? combo.name.slice(forcePrefix.length) : combo.name)
    : "";
  const [name, setName] = useState(initialName);
  const [steps, setSteps] = useState(() => (combo?.steps?.length ? combo.steps : (combo?.models || []).map((model) => ({ model }))).map((step) => ({ ...step, key: nextKey() })));
  const [dragIndex, setDragIndex] = useState(null);
  const [maxEffort, setMaxEffort] = useState(() => combo?.steps?.find((step) => step.maxEffort)?.maxEffort || "");
  const [showModelSelect, setShowModelSelect] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState("");
  const [modelAliases, setModelAliases] = useState({});

  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/models/alias").then((r) => r.ok ? r.json() : null).then((d) => d && setModelAliases(d.aliases || {})).catch(() => {});
  }, [isOpen]);

  const validateName = (value) => {
    if (!value.trim()) { setNameError("Name is required"); return false; }
    const full = forcePrefix + value;
    if (!VALID_NAME_REGEX.test(full)) { setNameError("Only letters, numbers, -, _ and . allowed"); return false; }
    setNameError("");
    return true;
  };

  const handleNameChange = (e) => {
    let value = e.target.value;
    // If user types prefix manually, strip it (we always prepend)
    if (forcePrefix && value.startsWith(forcePrefix)) value = value.slice(forcePrefix.length);
    setName(value);
    if (value) validateName(value); else setNameError("");
  };

  const newStep = (model) => ({ model, key: nextKey() });
  const models = steps.map((step) => step.model);
  const noneActive = steps.length > 0 && steps.every((step) => step.off);

  const addModels = (values) => {
    setSteps((prev) => {
      const known = new Set(prev.map((step) => step.model));
      return [...prev, ...[...new Set(values)].filter((value) => value && !known.has(value)).map(newStep)];
    });
  };
  const removeModels = (values) => {
    const gone = new Set(values);
    setSteps((prev) => prev.filter((step) => !gone.has(step.model)));
  };
  const moveStep = (from, to) => {
    setSteps((prev) => {
      if (to < 0 || to >= prev.length || from === to) return prev;
      const next = [...prev];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  };
  const duplicateStep = (index) => {
    setSteps((prev) => [...prev.slice(0, index + 1), newStep(prev[index].model), ...prev.slice(index + 1)]);
  };
  const handleDragEnter = (index) => {
    if (dragIndex === null || dragIndex === index) return;
    moveStep(dragIndex, index);
    setDragIndex(index);
  };

  const handleSave = async () => {
    if (!validateName(name)) return;
    setSaving(true);
    await onSave({
      name: forcePrefix + name.trim(),
      steps: steps.map(({ model, accounts, off }) => ({ model, ...(accounts?.length ? { accounts } : {}), ...(off ? { off: true } : {}), ...(maxEffort ? { maxEffort } : {}) })),
    });
    setSaving(false);
  };

  const isEdit = !!combo;

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title={title || (isEdit ? "Edit Combo" : "Create Combo")} size={status ? "lg" : "md"}>
        <div className="flex flex-col gap-3">
          <div>
            {forcePrefix ? (
              <>
                <label className="text-sm font-medium mb-1 block">Combo Name</label>
                <div className="flex items-stretch">
                  <span className="inline-flex items-center px-2 rounded-l border border-r-0 border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/[0.04] text-text-muted font-mono text-sm">{forcePrefix}</span>
                  <input value={name} onChange={handleNameChange} placeholder="my-combo"
                    className="flex-1 min-w-0 rounded-r border border-black/10 dark:border-white/10 bg-white dark:bg-black/20 px-2 py-1.5 font-mono text-sm outline-none focus:border-primary" />
                </div>
                {nameError && <p className="text-[11px] text-red-500 mt-0.5">{nameError}</p>}
              </>
            ) : (
              <Input label="Combo Name" value={name} onChange={handleNameChange} placeholder="my-combo" error={nameError} />
            )}
            <p className="text-[10px] text-text-muted mt-0.5">
              {forcePrefix ? `Auto-prefixed with "${forcePrefix}". ` : ""}Only letters, numbers, -, _ and . allowed
            </p>
          </div>

          <div>
            <p className="text-sm font-medium">Steps</p>
            <p className="mb-2 mt-0.5 text-[11px] leading-4 text-text-muted">
              {spreads
                ? "Accounts with agent slots share the agents and each agent stays in place. When they are full, the other steps take over in this order."
                : "Tried from top to bottom. A step whose accounts are full or limited is skipped at once."}
              {status ? " Duplicate a step to use the same model with another account." : ""}
            </p>
            {steps.length === 0 ? (
              <div className="text-center py-4 border border-dashed border-black/10 dark:border-white/10 rounded-none bg-black/[0.01] dark:bg-white/[0.01]">
                <span className="material-symbols-outlined text-text-muted text-xl mb-1">layers</span>
                <p className="text-xs text-text-muted">No models added yet</p>
              </div>
            ) : (
              <ol className="flex max-h-[55vh] min-w-0 flex-col gap-1.5 overflow-y-auto custom-scrollbar">
                {steps.map((step, index) => (
                  <ComboStepItem
                    key={step.key}
                    index={index}
                    step={step}
                    status={status}
                    isFirst={index === 0}
                    isLast={index === steps.length - 1}
                    dragging={dragIndex === index}
                    onChange={(next) => setSteps((prev) => prev.map((entry) => (entry.key === step.key ? next : entry)))}
                    onMove={moveStep}
                    onDuplicate={() => duplicateStep(index)}
                    onRemove={() => setSteps((prev) => prev.filter((entry) => entry.key !== step.key))}
                    onDragStart={setDragIndex}
                    onDragEnter={handleDragEnter}
                    onDragEnd={() => setDragIndex(null)}
                  />
                ))}
              </ol>
            )}
            <button onClick={() => setShowModelSelect(true)}
              className="w-full mt-2 py-2 border border-dashed border-black/10 dark:border-white/10 rounded-none text-xs text-primary font-medium hover:text-primary hover:border-w-16/50 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal flex items-center justify-center gap-1">
              <span className="material-symbols-outlined text-[16px]">add</span>
              Add Model
            </button>
            {noneActive && <p className="mt-1.5 text-[11px] text-danger" role="alert">Switch on at least one step.</p>}
          </div>

          {(status || maxEffort) && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium">Effort limit</p>
                <p className="mt-0.5 text-[11px] leading-4 text-text-muted">Requests above the limit are lowered to it. Lower efforts stay as they are.</p>
              </div>
              <Select options={EFFORT_OPTIONS} value={maxEffort} onChange={(event) => setMaxEffort(event.target.value)} aria-label="Effort limit" className="w-full shrink-0 sm:w-40" />
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <Button onClick={onClose} variant="ghost" fullWidth size="sm">Cancel</Button>
            <Button onClick={handleSave} fullWidth size="sm" disabled={!name.trim() || !!nameError || noneActive || saving}>
              {saving ? "Saving..." : isEdit ? "Save" : "Create"}
            </Button>
          </div>
        </div>
      </Modal>

      {showModelSelect && (
        <ModelSelectModal isOpen={showModelSelect} onClose={() => setShowModelSelect(false)}
          onSelect={(model) => addModels([model.value])} onDeselect={(model) => removeModels([model.value])}
          onSelectBatch={(items) => addModels(items.map((m) => m?.value || m?.name || m))}
          onDeselectBatch={(items) => removeModels(items.map((m) => m?.value || m?.name || m))}
          activeProviders={activeProviders} modelAliases={modelAliases}
          title="Add Model to Combo" kindFilter={kindFilter}
          addedModelValues={models} closeOnSelect={false} />
      )}
    </>
  );
}
