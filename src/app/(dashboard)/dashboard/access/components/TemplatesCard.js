"use client";

import { useState } from "react";
import { Button, Card, ConfirmModal, Input, Modal } from "@/shared/components/ui";
import LimitEditor from "./LimitEditor.js";
import { draftFromLimits, draftToPayload, limitsSummary, validateDraft } from "./format.js";

async function requestJson(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

export default function TemplatesCard({ templates, catalog, onChanged }) {
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const list = templates || [];
  const validation = editor ? validateDraft(editor.draft) : { ok: true, errors: [] };
  const trimmedName = editor ? editor.name.trim() : "";
  const nameError = editor && !trimmedName ? "Name is required" : "";
  const canSave = !!editor && !nameError && trimmedName.length <= 64 && validation.ok && !busy;

  function openEditor(template) {
    setError("");
    setEditor({
      id: template?.id || "",
      name: template?.name || "",
      draft: draftFromLimits(template?.limits || null),
    });
  }

  async function saveTemplate() {
    if (!canSave) return;
    setBusy("save");
    setError("");
    try {
      const payload = { name: trimmedName, limits: draftToPayload(editor.draft) };
      if (editor.id) {
        await requestJson(`/api/access/templates/${editor.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } else {
        await requestJson("/api/access/templates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      setEditor(null);
      if (onChanged) await onChanged();
      setNotice("Template saved.");
    } catch (err) {
      setError(err.message || "Failed to save template");
    } finally {
      setBusy("");
    }
  }

  async function deleteTemplate() {
    const template = confirmDelete;
    if (!template || busy) return;
    setBusy("delete");
    setError("");
    try {
      await requestJson(`/api/access/templates/${template.id}`, { method: "DELETE" });
      setConfirmDelete(null);
      if (onChanged) await onChanged();
      setNotice(`Template "${template.name}" deleted.`);
    } catch (err) {
      setError(err.message || "Failed to delete template");
      setConfirmDelete(null);
    } finally {
      setBusy("");
    }
  }

  const footer = (
    <>
      <Button type="button" variant="ghost" onClick={() => setEditor(null)} disabled={busy === "save"}>
        Cancel
      </Button>
      <Button
        type="button"
        onClick={saveTemplate}
        loading={busy === "save"}
        disabled={!canSave}
      >
        {editor?.id ? "Save template" : "Create template"}
      </Button>
    </>
  );

  return (
    <Card
      title="Templates"
      subtitle="Reusable limit sets. Applying a template copies its limits into the account."
      icon="dashboard_customize"
      action={
        <Button
          type="button"
          size="sm"
          variant="ghost"
          icon={open ? "expand_less" : "expand_more"}
          aria-expanded={open}
          aria-label={open ? "Collapse templates" : "Expand templates"}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Hide" : "Show"}
        </Button>
      }
    >
      {open ? (
        <div className="flex flex-col gap-3">
          {error && !editor ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
          {notice ? <p role="status" className="text-[12px] text-muted">{notice}</p> : null}

          {list.length ? (
            <div className="flex flex-col">
              {list.map((template) => (
                <div
                  key={template.id}
                  className="flex flex-col gap-2 py-2.5 border-b border-w-5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] text-foreground truncate">{template.name}</p>
                    <p className="text-[12px] text-muted">{limitsSummary(template.limits, catalog)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!!busy}
                      onClick={() => openEditor(template)}
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!!busy}
                      onClick={() => setConfirmDelete(template)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-muted">No templates yet. Create one to reuse limits when adding accounts.</p>
          )}

          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              icon="add"
              onClick={() => openEditor(null)}
            >
              New template
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        isOpen={!!editor}
        onClose={() => setEditor(null)}
        title={editor?.id ? "Edit template" : "New template"}
        size="full"
        footer={footer}
      >
        {editor ? (
          <div className="flex flex-col gap-3">
            {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
            <Input
              id="access-template-name"
              label="Name"
              required
              value={editor.name}
              onChange={(event) => setEditor({ ...editor, name: event.target.value })}
              error={editor.name && nameError ? nameError : ""}
              maxLength={64}
            />
            <LimitEditor
              draft={editor.draft}
              onChange={(draft) => setEditor({ ...editor, draft })}
              catalog={catalog}
              snapshot={null}
              disabled={busy === "save"}
            />
          </div>
        ) : null}
      </Modal>

      <ConfirmModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={deleteTemplate}
        title="Delete template"
        message={confirmDelete
          ? `Delete template "${confirmDelete.name}"? Accounts that used it keep their current limits.`
          : ""}
        confirmText="Delete template"
        loading={busy === "delete"}
      />
    </Card>
  );
}
