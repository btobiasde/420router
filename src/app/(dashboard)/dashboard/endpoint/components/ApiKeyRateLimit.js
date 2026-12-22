"use client";

import { useEffect, useState } from "react";
import { Button, Input, Modal } from "@/shared/components/ui";

const MAX = 1000000;

export default function ApiKeyRateLimit({ apiKey, onSave, open, onClose }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!open) return;
    setText(Number.isInteger(apiKey.requestLimit) ? String(apiKey.requestLimit) : "");
    setErr("");
  }, [open, apiKey]);

  const handleSave = async () => {
    const trimmed = text.trim();
    let requestLimit = null;
    if (trimmed) {
      const n = Number(trimmed);
      if (!Number.isInteger(n) || n < 1 || n > MAX) {
        setErr(`Use a whole number from 1 to ${MAX.toLocaleString("en-US")}, or leave it empty.`);
        return;
      }
      requestLimit = n;
    }
    setSaving(true);
    setErr("");
    try {
      const ok = await onSave({ requestLimit });
      if (ok === false) throw new Error("Could not save the rate limit.");
      onClose();
    } catch (e) {
      setErr(e.message || "Could not save the rate limit.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={`Rate limit · ${apiKey.name || "API key"}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[12px] text-muted">
          Maximum API calls this key may make per minute. Leave empty for no limit. Each call counts as one request.
        </p>
        <Input
          label="Requests per minute"
          type="number"
          min={1}
          max={MAX}
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="No limit"
          error={err}
        />
      </div>
    </Modal>
  );
}
