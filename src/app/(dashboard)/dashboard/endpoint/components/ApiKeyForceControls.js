"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, Input, Modal } from "@/shared/components/ui";
import ModelSelectModal from "@/shared/components/ModelSelectModal";

const EFFORT_SUGGESTIONS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "on", "off"];

function emptyRow() {
  return { model: "", effort: "" };
}

function rowsFromKey(apiKey) {
  const rules = Array.isArray(apiKey.forceRules) ? apiKey.forceRules : [];
  const mapped = rules
    .map((row) => ({
      model: row?.model || "",
      effort: row?.effort || "",
    }))
    .filter((row) => row.model || row.effort);
  if (mapped.length) return mapped;
  if (apiKey.forceThinking) {
    return [{ model: apiKey.forceModel || "*", effort: apiKey.forceThinking }];
  }
  return [emptyRow()];
}

function modelValue(model) {
  if (!model) return "";
  if (typeof model === "string") return model;
  return model.value || model.id || model.name || "";
}

export default function ApiKeyForceControls({ apiKey, onSave, open, onClose }) {
  const [forceModel, setForceModel] = useState(apiKey.forceModel || "");
  const [rows, setRows] = useState(() => rowsFromKey(apiKey));
  const [saving, setSaving] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [activeProviders, setActiveProviders] = useState([]);
  const [picker, setPicker] = useState(null);

  useEffect(() => {
    if (!open) return;
    setForceModel(apiKey.forceModel || "");
    setRows(rowsFromKey(apiKey));
  }, [open, apiKey]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([
      fetch("/api/v1/models").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/combos").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/providers").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([modelsData, combosData, providersData]) => {
      if (cancelled) return;
      const ids = new Set();
      for (const combo of combosData?.combos || []) {
        if (combo?.name) ids.add(combo.name);
      }
      for (const model of modelsData?.data || []) {
        if (model?.id) ids.add(model.id);
      }
      ids.add("*");
      setCatalog([...ids].sort((a, b) => a.localeCompare(b)));
      setActiveProviders((providersData?.connections || []).filter((c) => c.isActive !== false));
    });
    return () => { cancelled = true; };
  }, [open]);

  const datalistId = `api-key-models-${apiKey.id}`;
  const effortListId = `api-key-efforts-${apiKey.id}`;
  const catalogWithCurrent = useMemo(() => {
    const ids = new Set(catalog);
    if (forceModel) ids.add(forceModel);
    for (const row of rows) {
      if (row.model) ids.add(row.model);
    }
    return [...ids];
  }, [catalog, forceModel, rows]);

  const updateRow = (index, field, value) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  const handlePick = (model) => {
    const value = modelValue(model);
    if (!value) return;
    if (picker === "force") setForceModel(value);
    else if (typeof picker === "number") updateRow(picker, "model", value);
    setPicker(null);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        forceModel: forceModel.trim(),
        forceRules: rows
          .map((row) => ({
            model: row.model.trim() || "*",
            effort: row.effort.trim(),
          }))
          .filter((row) => row.effort),
        forceThinking: "",
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={open}
        onClose={onClose}
        title={`Model / Effort · ${apiKey.name || "API key"}`}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button onClick={handleSave} loading={saving}>Save</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-xs font-medium text-muted mb-1">Always use this model</p>
            <div className="flex gap-2">
              <Input
                value={forceModel}
                onChange={(e) => setForceModel(e.target.value)}
                placeholder="empty = keep CLI model, e.g. free"
                inputClassName="font-mono text-xs"
                list={datalistId}
              />
              <Button size="sm" variant="secondary" onClick={() => setPicker("force")}>Browse</Button>
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-medium text-muted">model = effort</p>
              <Button
                size="sm"
                variant="secondary"
                icon="add"
                onClick={() => setRows((prev) => [...prev, emptyRow()])}
              >
                Add
              </Button>
            </div>
            <p className="text-[11px] text-muted mb-2">
              Pick a model from the live catalog or type an id. Effort is the provider name (`high`, `xhigh`, `on`, `none`, or a budget like `8192`). `*` matches every model. First match wins. These models are also prepended to `/v1/models` for this key.
            </p>
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto] gap-2 text-[11px] font-medium text-muted px-0.5">
                <span>Model</span>
                <span>Effort</span>
                <span className="w-8" />
                <span className="w-8" />
              </div>
              {rows.map((row, index) => (
                <div key={index} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto] gap-2 items-center">
                  <Input
                    value={row.model}
                    onChange={(e) => updateRow(index, "model", e.target.value)}
                    placeholder="free, cu/auto, *"
                    inputClassName="font-mono text-xs"
                    list={datalistId}
                  />
                  <Input
                    value={row.effort}
                    onChange={(e) => updateRow(index, "effort", e.target.value)}
                    placeholder="high"
                    inputClassName="font-mono text-xs"
                    list={effortListId}
                  />
                  <Button size="sm" variant="ghost" onClick={() => setPicker(index)}>Browse</Button>
                  <button
                    type="button"
                    onClick={() => setRows((prev) => (prev.length === 1 ? [emptyRow()] : prev.filter((_, i) => i !== index)))}
                    className="flex size-8 items-center justify-center border border-w-10 text-muted hover:text-danger hover:bg-danger-soft transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
                    title="Remove"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <datalist id={datalistId}>
          {catalogWithCurrent.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
        <datalist id={effortListId}>
          {EFFORT_SUGGESTIONS.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
      </Modal>
      <ModelSelectModal
        isOpen={picker !== null}
        onClose={() => setPicker(null)}
        onSelect={handlePick}
        activeProviders={activeProviders}
        title="Select model"
        kindFilter={null}
      />
    </>
  );
}
