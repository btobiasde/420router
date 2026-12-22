"use client";

import { useEffect, useState } from "react";
import { Button, Modal } from "@/shared/components/ui";

const MAX_CHARS = 8000;

export default function ApiKeyPromptControls({ apiKey, onSave, open, onClose }) {
  const [text, setText] = useState(apiKey.customPrompt || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setText(apiKey.customPrompt || "");
      setErr("");
    }
  }, [open, apiKey]);

  const tooLong = text.length > MAX_CHARS;

  const handleSave = async () => {
    if (tooLong) {
      setErr(`Keep it under ${MAX_CHARS} characters.`);
      return;
    }
    setSaving(true);
    setErr("");
    try {
      const ok = await onSave({ customPrompt: text.trim() });
      if (ok === false) throw new Error("Could not save the instructions.");
      onClose();
    } catch (e) {
      setErr(e.message || "Could not save the instructions.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={`Instructions · ${apiKey.name || "API key"}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} loading={saving} disabled={tooLong}>Save</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[12px] text-muted">
          Added to the system prompt of every request made with this key, after the global custom prompt. Use it for this user&apos;s rules: language, style, which model to use for what.
        </p>
        <p className="text-[11px] text-warning">
          Changing it makes every open chat of this key rebuild its prompt cache once. Change it between tasks, not mid-task.
        </p>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Instructions</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            autoFocus
            aria-invalid={!!err || tooLong}
            placeholder="e.g. Start a new chat for each new task. Use Opus 5.5 for routine work and Fable only for hard problems."
            className="w-full bg-well border border-w-10 p-2 text-[12px] text-foreground focus:outline-none hover:border-w-16 focus:border-w-40"
          />
          <span className={`text-right font-mono text-[11px] ${tooLong ? "text-danger" : "text-muted"}`}>{text.length} / {MAX_CHARS}</span>
        </label>
        {err && <span className="text-[12px] text-danger" role="alert">{err}</span>}
      </div>
    </Modal>
  );
}
