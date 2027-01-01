"use client";

import { useEffect, useState } from "react";
import { Button, Modal, Select, Skeleton } from "@/shared/components/ui";

const POSITIONS = [
  { value: "last", label: "Last - only when everything before it is full or failing" },
  { value: "first", label: "First - try it before all others" },
];

const stepsOf = (combo) => (combo.steps?.length ? combo.steps : (combo.models || []).map((model) => ({ model })));

export default function AddToComboModal({ model, onClose, onAdded }) {
  const [combos, setCombos] = useState(null);
  const [comboId, setComboId] = useState("");
  const [position, setPosition] = useState("last");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/combos", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((body) => {
        if (!active) return;
        const list = (body.combos || []).filter((combo) => !combo.kind || combo.kind === "llm");
        setCombos(list);
        setComboId(list[0]?.id || "");
      })
      .catch(() => {
        if (!active) return;
        setCombos([]);
        setError("The combos could not be loaded.");
      });
    return () => { active = false; };
  }, []);

  const combo = combos?.find((entry) => entry.id === comboId);
  const already = combo ? stepsOf(combo).some((step) => step.model === model.id && !step.off) : false;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const fresh = await fetch("/api/combos", { cache: "no-store" }).then((res) => res.json());
      const current = (fresh.combos || []).find((entry) => entry.id === comboId);
      if (!current) throw new Error("missing");
      const steps = stepsOf(current);
      const next = position === "first" ? [{ model: model.id }, ...steps] : [...steps, { model: model.id }];
      const res = await fetch(`/api/combos/${comboId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: current.name, steps: next }),
      });
      if (!res.ok) throw new Error("save");
      onAdded(current.name);
    } catch {
      setError("The combo could not be changed. Try again.");
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Use in a combo"
      size="md"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!combo || already}>Add model</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        <p className="break-all font-mono text-[13px] text-w-90">{model.id}</p>
        {combos === null ? <Skeleton className="h-9 w-full" /> : (
          <>
            <Select label="Combo" value={comboId} onChange={(e) => setComboId(e.target.value)} options={combos.map((entry) => ({ value: entry.id, label: entry.name }))} />
            <Select label="Position" value={position} onChange={(e) => setPosition(e.target.value)} options={POSITIONS} />
          </>
        )}
        {already ? <p className="text-[13px] text-muted">This combo already uses the model.</p> : null}
        {error ? <p role="alert" className="text-[13px] text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}
