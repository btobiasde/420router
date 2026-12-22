"use client";

import { useEffect, useState } from "react";
import { Badge, Button, ConfirmModal, Input, Select, Toggle } from "@/shared/components/ui";
import Drawer from "@/shared/components/Drawer";
import LimitEditor from "./LimitEditor.js";
import ShareLinkModal from "@/app/share/ShareLinkModal.js";
import {
  draftFromLimits,
  draftToPayload,
  formatUsd,
  providerLabel,
  randomPassword,
  validateDraft,
} from "./format.js";

async function requestJson(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

function Section({ title, subtitle, children }) {
  return (
    <section className="flex flex-col gap-3 border border-w-10 bg-well p-4">
      <div className="flex flex-col gap-1">
        <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{`// ${title}`}</h3>
        {subtitle ? <p className="text-[12px] text-muted">{subtitle}</p> : null}
      </div>
      {children}
    </section>
  );
}

export default function AccountDrawer({
  account,
  isOpen,
  onClose,
  templates,
  catalog,
  onRefresh,
  onDeleted,
}) {
  const [draft, setDraft] = useState(() => draftFromLimits(null));
  const [noteDraft, setNoteDraft] = useState("");
  const [templatePick, setTemplatePick] = useState("");
  const [pendingTemplate, setPendingTemplate] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmUnassign, setConfirmUnassign] = useState(null);
  const [newKeyName, setNewKeyName] = useState("");
  const [freshKey, setFreshKey] = useState(null);
  const [shareKey, setShareKey] = useState(null);
  const [copied, setCopied] = useState("");
  const [keyLimitEdits, setKeyLimitEdits] = useState({});
  const [keyLimitErrors, setKeyLimitErrors] = useState({});
  const [loginEnabledDraft, setLoginEnabledDraft] = useState(false);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [justSetPassword, setJustSetPassword] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!account || !isOpen) return;
    setDraft(draftFromLimits(account.limits));
    setNoteDraft(account.note || "");
    setTemplatePick("");
    setPendingTemplate(null);
    setConfirmDelete(false);
    setConfirmUnassign(null);
    setNewKeyName("");
    setFreshKey(null);
    setShareKey(null);
    setCopied("");
    setKeyLimitEdits({});
    setKeyLimitErrors({});
    setLoginEnabledDraft(!!account.loginEnabled);
    setPasswordDraft("");
    setJustSetPassword("");
    setBusy("");
    setError("");
    setNotice("");
  }, [account?.id, isOpen]);

  useEffect(() => {
    if (!account) return;
    setLoginEnabledDraft(!!account.loginEnabled);
  }, [account?.loginEnabled, account?.id]);

  if (!isOpen || !account) return null;

  const snapshot = account.snapshot || { rules: [], spend: { today: 0, week: 0, month: 0 }, byProvider: [], byModel: [] };
  const validation = validateDraft(draft);
  const noteChanged = (noteDraft || "").trim() !== (account.note || "");
  const limitsValid = validation.ok;

  async function copyValue(value, key) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  async function saveNote() {
    if (!noteChanged || busy) return;
    setBusy("note");
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/access/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: noteDraft.trim() || null }),
      });
      const data = await onRefresh();
      const fresh = data?.accounts?.find((item) => item.id === account.id);
      if (fresh) setNoteDraft(fresh.note || "");
      setNotice("Note saved.");
    } catch (err) {
      setError(err.message || "Failed to save note");
    } finally {
      setBusy("");
    }
  }

  async function saveLimits() {
    if (!limitsValid || busy) return;
    setBusy("limits");
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/access/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limits: draftToPayload(draft) }),
      });
      const data = await onRefresh();
      const fresh = data?.accounts?.find((item) => item.id === account.id);
      if (fresh) setDraft(draftFromLimits(fresh.limits));
      setNotice("Limits saved.");
    } catch (err) {
      setError(err.message || "Failed to save limits");
    } finally {
      setBusy("");
    }
  }

  async function applyTemplate() {
    if (!pendingTemplate || busy) return;
    const template = pendingTemplate;
    setBusy("template");
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/access/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limits: template.limits }),
      });
      setPendingTemplate(null);
      const data = await onRefresh();
      const fresh = data?.accounts?.find((item) => item.id === account.id);
      if (fresh) setDraft(draftFromLimits(fresh.limits));
      setNotice(`Limits replaced with template "${template.name}".`);
    } catch (err) {
      setError(err.message || "Failed to apply template");
    } finally {
      setBusy("");
    }
  }

  async function createKey() {
    const name = newKeyName.trim();
    if (!name || busy) return;
    setBusy("create-key");
    setError("");
    setNotice("");
    try {
      const body = await requestJson(`/api/access/accounts/${account.id}/keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const key = body.data?.key;
      setFreshKey(key ? { name: key.name, key: key.key } : null);
      setNewKeyName("");
      await onRefresh();
      setNotice("API key created.");
    } catch (err) {
      setError(err.message || "Failed to create key");
    } finally {
      setBusy("");
    }
  }

  async function toggleKeyActive(key) {
    const token = `key-active-${key.id}`;
    if (busy) return;
    setBusy(token);
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/keys/${key.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !key.isActive }),
      });
      await onRefresh();
      setNotice(key.isActive ? `Key "${key.name}" disabled.` : `Key "${key.name}" enabled.`);
    } catch (err) {
      setError(err.message || "Failed to update key");
    } finally {
      setBusy("");
    }
  }

  function keyLimitRaw(key) {
    if (keyLimitEdits[key.id] !== undefined) return keyLimitEdits[key.id];
    return Number.isInteger(key.requestLimit) ? String(key.requestLimit) : "";
  }

  function keyLimitError(key) {
    const raw = keyLimitRaw(key).trim();
    if (!raw) return "";
    if (!/^\d+$/.test(raw)) return "Whole number from 1 to 1000000, or empty";
    const n = Number(raw);
    if (n < 1 || n > 1000000) return "Whole number from 1 to 1000000, or empty";
    return "";
  }

  async function saveKeyLimit(key) {
    const raw = keyLimitRaw(key).trim();
    const current = Number.isInteger(key.requestLimit) ? String(key.requestLimit) : "";
    const message = keyLimitError(key);
    if (message) {
      setKeyLimitErrors((prev) => ({ ...prev, [key.id]: message }));
      return;
    }
    if (raw === current || busy) return;
    const token = `key-limit-${key.id}`;
    setBusy(token);
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/keys/${key.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestLimit: raw === "" ? null : Number(raw) }),
      });
      await onRefresh();
      setKeyLimitEdits((prev) => {
        const next = { ...prev };
        delete next[key.id];
        return next;
      });
      setKeyLimitErrors((prev) => {
        const next = { ...prev };
        delete next[key.id];
        return next;
      });
      setNotice(`Requests per minute saved for "${key.name}".`);
    } catch (err) {
      setError(err.message || "Failed to save request limit");
    } finally {
      setBusy("");
    }
  }

  async function removeKeyFromAccount() {
    const key = confirmUnassign;
    if (!key || busy) return;
    setBusy("unassign");
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/access/accounts/${account.id}/keys/${key.id}/unassign`, {
        method: "POST",
      });
      setConfirmUnassign(null);
      await onRefresh();
      setNotice(`Key "${key.name}" removed from account. It is now unassigned and has no spend limits.`);
    } catch (err) {
      setError(err.message || "Failed to remove key");
    } finally {
      setBusy("");
    }
  }

  const loginChanged = loginEnabledDraft !== !!account.loginEnabled
    || (loginEnabledDraft && passwordDraft.length > 0);
  const passwordError = loginEnabledDraft && passwordDraft && passwordDraft.length < 8
    ? "Password must be at least 8 characters"
    : "";
  const needsPassword = loginEnabledDraft && !account.loginEnabled && !passwordDraft;
  const canSaveLogin = loginChanged && !needsPassword && !passwordError && !busy;

  async function saveLogin() {
    if (!canSaveLogin) return;
    setBusy("login");
    setError("");
    setNotice("");
    const savedPassword = loginEnabledDraft ? passwordDraft : "";
    try {
      const payload = loginEnabledDraft
        ? { loginEnabled: true, ...(passwordDraft ? { password: passwordDraft } : {}) }
        : { loginEnabled: false };
      await requestJson(`/api/access/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setPasswordDraft("");
      if (savedPassword) setJustSetPassword(savedPassword);
      await onRefresh();
      setNotice(loginEnabledDraft
        ? (savedPassword ? "Login enabled and password updated." : "Login settings saved.")
        : "Login disabled. The password was cleared.");
    } catch (err) {
      setError(err.message || "Failed to update login settings");
    } finally {
      setBusy("");
    }
  }

  async function toggleAccountActive() {
    if (busy) return;
    setBusy("status");
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/access/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !account.isActive }),
      });
      await onRefresh();
      setNotice(account.isActive ? "Account disabled. Its keys are rejected." : "Account enabled.");
    } catch (err) {
      setError(err.message || "Failed to update account");
    } finally {
      setBusy("");
    }
  }

  async function deleteAccount() {
    if (busy) return;
    setBusy("delete");
    setError("");
    try {
      await requestJson(`/api/access/accounts/${account.id}`, { method: "DELETE" });
      setConfirmDelete(false);
      if (onDeleted) onDeleted(account);
      onClose();
    } catch (err) {
      setError(err.message || "Failed to delete account");
    } finally {
      setBusy("");
    }
  }

  const templateOptions = (templates || []).map((template) => ({ value: template.id, label: template.name }));

  return (
    <>
      <Drawer isOpen={isOpen} onClose={onClose} title={account.name} width="lg">
      <div className="flex flex-col gap-4">
        {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
        {notice ? <p role="status" className="text-[12px] text-muted">{notice}</p> : null}

        <Section title="Overview">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-medium text-foreground">{account.name}</span>
            <span className="text-[12px] font-mono text-muted">@{account.username}</span>
            <Badge variant={account.isActive ? "success" : "default"} size="sm">
              {account.isActive ? "Active" : "Disabled"}
            </Badge>
            {account.loginEnabled ? <Badge variant="primary" size="sm">login</Badge> : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                id="access-drawer-note"
                label="Note"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                placeholder="Internal note"
                maxLength={500}
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={saveNote}
                loading={busy === "note"}
                disabled={!noteChanged || !!busy}
                className="sm:mb-[1px]"
              >
                Save note
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              ["Today", snapshot.spend?.today || 0],
              ["This week", snapshot.spend?.week || 0],
              ["This month", snapshot.spend?.month || 0],
            ].map(([label, value]) => (
              <div key={label} className="border border-w-10 bg-surface px-2.5 py-2">
                <p className="text-[11px] text-muted">{label}</p>
                <p className="text-[15px] font-mono text-foreground">{formatUsd(value)}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <p className="text-[12px] font-medium text-muted">Top providers this month</p>
              {snapshot.byProvider?.length ? (
                snapshot.byProvider.map((item) => (
                  <div key={item.provider} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="truncate text-foreground">{providerLabel(item.provider, catalog)}</span>
                    <span className="shrink-0 font-mono text-muted">{formatUsd(item.cost)}</span>
                  </div>
                ))
              ) : (
                <p className="text-[12px] text-muted">No usage this month.</p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-[12px] font-medium text-muted">Top models this month</p>
              {snapshot.byModel?.length ? (
                snapshot.byModel.map((item) => (
                  <div key={`${item.provider}|${item.model}`} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="min-w-0 truncate text-foreground" title={`${item.model} · ${providerLabel(item.provider, catalog)}`}>
                      {item.model}
                    </span>
                    <span className="shrink-0 font-mono text-muted">{formatUsd(item.cost)}</span>
                  </div>
                ))
              ) : (
                <p className="text-[12px] text-muted">No usage this month.</p>
              )}
            </div>
          </div>
        </Section>

        <Section title="Limits" subtitle="Spend is measured in USD list-price cost across all keys of this account.">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Select
              label="Apply template"
              options={templateOptions}
              value={templatePick}
              onChange={(event) => {
                const value = event.target.value;
                setTemplatePick("");
                const template = (templates || []).find((item) => item.id === value);
                if (template) setPendingTemplate(template);
              }}
              placeholder="Choose a template..."
              className="flex-1"
              disabled={!!busy || !templateOptions.length}
            />
          </div>
          <LimitEditor
            draft={draft}
            onChange={setDraft}
            catalog={catalog}
            snapshot={snapshot}
            disabled={!!busy}
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={saveLimits}
              loading={busy === "limits"}
              disabled={!limitsValid || !!busy}
            >
              Save limits
            </Button>
            {!limitsValid ? <span className="text-[11px] text-danger">Fix the highlighted rules to save.</span> : null}
          </div>
        </Section>

        <Section title="API keys" subtitle="Keys share this account's spend limits. Requests per minute applies per key.">
          {freshKey ? (
            <div className="border border-w-10 bg-surface p-2.5 flex flex-col gap-2">
              <p className="text-[12px] text-warning">
                Copy this key now. It is shown only once.
              </p>
              <code className="text-[12px] font-mono text-foreground break-all">{freshKey.key}</code>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={copied === "fresh" ? "check" : "content_copy"}
                  onClick={() => copyValue(freshKey.key, "fresh")}
                >
                  {copied === "fresh" ? "Copied" : "Copy key"}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setFreshKey(null)}>
                  Hide
                </Button>
              </div>
            </div>
          ) : null}

          {account.keys?.length ? (
            <div className="flex flex-col gap-2">
              {account.keys.map((key) => {
                const raw = keyLimitRaw(key);
                const current = Number.isInteger(key.requestLimit) ? String(key.requestLimit) : "";
                const validationMessage = keyLimitErrors[key.id] || keyLimitError(key);
                const limitChanged = raw.trim() !== current;
                const activeBusy = busy === `key-active-${key.id}`;
                const limitBusy = busy === `key-limit-${key.id}`;
                return (
                  <div key={key.id} className="border border-w-10 bg-surface p-2.5 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] text-foreground truncate">{key.name}</p>
                        <code className="text-[11px] font-mono text-muted break-all">{key.maskedKey}</code>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          icon={copied === `mask-${key.id}` ? "check" : "content_copy"}
                          onClick={() => copyValue(key.maskedKey, `mask-${key.id}`)}
                        >
                          {copied === `mask-${key.id}` ? "Copied" : "Copy"}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={!!busy}
                          onClick={() => setShareKey(key)}
                        >
                          Share link
                        </Button>
                        <Toggle
                          size="sm"
                          checked={key.isActive}
                          disabled={!!busy}
                          onChange={() => toggleKeyActive(key)}
                          label={key.isActive ? "Active" : "Disabled"}
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                      <div className="flex items-end gap-2">
                        <Input
                          id={`access-key-limit-${key.id}`}
                          label="Requests per minute"
                          inputMode="numeric"
                          value={raw}
                          disabled={!!busy}
                          onChange={(event) => {
                            const value = event.target.value;
                            setKeyLimitEdits((prev) => ({ ...prev, [key.id]: value }));
                            setKeyLimitErrors((prev) => {
                              if (!prev[key.id]) return prev;
                              const next = { ...prev };
                              delete next[key.id];
                              return next;
                            });
                          }}
                          error={validationMessage}
                          placeholder="No limit"
                          className="w-36"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={limitBusy}
                          disabled={!limitChanged || !!validationMessage || !!busy}
                          onClick={() => saveKeyLimit(key)}
                          className="mb-[1px]"
                        >
                          Save
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted">
                          {key.monthSpend ? `${formatUsd(key.monthSpend)} this month` : "No spend this month"}
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={!!busy}
                          loading={busy === "unassign" && confirmUnassign?.id === key.id}
                          onClick={() => setConfirmUnassign(key)}
                        >
                          Remove from account
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[12px] text-muted">No API keys on this account yet.</p>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              id="access-new-key-name"
              label="New key name"
              value={newKeyName}
              onChange={(event) => setNewKeyName(event.target.value)}
              placeholder="Laptop"
              maxLength={64}
              className="flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              icon="add"
              loading={busy === "create-key"}
              disabled={!newKeyName.trim() || !!busy}
              onClick={createKey}
            >
              Create key
            </Button>
          </div>
        </Section>

        <Section title="Login" subtitle={`Dashboard username: ${account.username}`}>
          <Toggle
            checked={loginEnabledDraft}
            onChange={(value) => {
              setLoginEnabledDraft(value);
              if (!value) setPasswordDraft("");
            }}
            disabled={!!busy}
            label="Allow dashboard login"
            description="Optional. Without login this account only holds API keys and limits."
          />

          {loginEnabledDraft && account.loginEnabled && !passwordDraft ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                icon="key"
                disabled={!!busy}
                onClick={() => setPasswordDraft(randomPassword())}
              >
                Reset password
              </Button>
            </div>
          ) : null}

          {loginEnabledDraft && (!account.loginEnabled || passwordDraft) ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                id="access-login-password"
                label={account.loginEnabled ? "New password" : "Password"}
                type="text"
                autoComplete="new-password"
                value={passwordDraft}
                onChange={(event) => setPasswordDraft(event.target.value)}
                error={passwordDraft ? passwordError : ""}
                hint="At least 8 characters."
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPasswordDraft(randomPassword())}
                disabled={!!busy}
                className="sm:mb-[18px]"
              >
                Generate
              </Button>
            </div>
          ) : null}

          {needsPassword ? (
            <p className="text-[11px] text-danger">Generate or enter a password to enable login.</p>
          ) : null}

          {loginEnabledDraft && passwordDraft ? (
            <div className="border border-w-10 bg-surface p-2.5 flex flex-col gap-1.5">
              <p className="text-[11px] text-warning">
                Copy this password now. It cannot be shown again after saving.
              </p>
              <div className="flex items-center gap-2">
                <code className="text-[12px] font-mono text-foreground break-all flex-1">{passwordDraft}</code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={copied === "login-draft" ? "check" : "content_copy"}
                  onClick={() => copyValue(passwordDraft, "login-draft")}
                >
                  {copied === "login-draft" ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
          ) : null}

          {justSetPassword ? (
            <div className="border border-w-10 bg-surface p-2.5 flex flex-col gap-1.5">
              <p className="text-[11px] text-warning">
                New password saved. It is shown only once.
              </p>
              <div className="flex items-center gap-2">
                <code className="text-[12px] font-mono text-foreground break-all flex-1">{justSetPassword}</code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={copied === "just-set" ? "check" : "content_copy"}
                  onClick={() => copyValue(justSetPassword, "just-set")}
                >
                  {copied === "just-set" ? "Copied" : "Copy"}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setJustSetPassword("")}>
                  Dismiss
                </Button>
              </div>
            </div>
          ) : null}

          <div>
            <Button
              type="button"
              onClick={saveLogin}
              loading={busy === "login"}
              disabled={!canSaveLogin || !!busy}
            >
              Save login
            </Button>
          </div>
        </Section>

        <Section title="Danger zone">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="button"
              variant={account.isActive ? "secondary" : "primary"}
              loading={busy === "status"}
              disabled={!!busy}
              onClick={toggleAccountActive}
            >
              {account.isActive ? "Disable account" : "Enable account"}
            </Button>
            <Button
              type="button"
              variant="danger"
              icon="delete"
              disabled={!!busy}
              onClick={() => setConfirmDelete(true)}
            >
              Delete account
            </Button>
          </div>
          <p className="text-[11px] text-muted">
            Disabling rejects every request made with this account's keys. Deleting detaches the keys and deactivates them.
          </p>
        </Section>
      </div>
      </Drawer>

      <ShareLinkModal
        isOpen={!!shareKey}
        onClose={() => setShareKey(null)}
        apiKey={shareKey}
      />
      <ConfirmModal
        isOpen={!!pendingTemplate}
        onClose={() => setPendingTemplate(null)}
        onConfirm={applyTemplate}
        title="Apply template"
        message={pendingTemplate
          ? `Replace all limits on this account with the "${pendingTemplate.name}" template? Current rules and restrictions will be overwritten.`
          : ""}
        confirmText="Replace limits"
        loading={busy === "template"}
      />
      <ConfirmModal
        isOpen={!!confirmUnassign}
        onClose={() => setConfirmUnassign(null)}
        onConfirm={removeKeyFromAccount}
        title="Remove key from account"
        message={confirmUnassign
          ? `Remove "${confirmUnassign.name}" from ${account.name}? The key becomes unassigned and has no spend limits.`
          : ""}
        confirmText="Remove key"
        loading={busy === "unassign"}
      />
      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteAccount}
        title="Delete account"
        message={`Delete ${account.name}? All its API keys are deactivated and detached, so they stop working instead of becoming unlimited. This cannot be undone.`}
        confirmText="Delete account"
        loading={busy === "delete"}
      />
    </>
  );
}
