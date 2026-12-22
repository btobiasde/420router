"use client";

import { useEffect, useState } from "react";
import { Button, Input, Modal, SegmentedControl, Toggle } from "@/shared/components/ui";
import LimitEditor from "./LimitEditor.js";
import {
  deriveUsername,
  draftFromLimits,
  draftToPayload,
  limitsSummary,
  randomPassword,
  usernameError,
  validateDraft,
} from "./format.js";

const LIMIT_MODES = [
  { value: "none", label: "No limit" },
  { value: "template", label: "Template" },
  { value: "custom", label: "Custom" },
];

export default function NewAccountModal({ isOpen, onClose, templates, catalog, onCreated, initialName = "", assignKey = null }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [limitMode, setLimitMode] = useState("none");
  const [templateId, setTemplateId] = useState("");
  const [customDraft, setCustomDraft] = useState(() => draftFromLimits(null));
  const [loginEnabled, setLoginEnabled] = useState(false);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const preset = String(initialName || "").trim();
    setName(preset);
    setUsername(preset ? deriveUsername(preset) : "");
    setUsernameTouched(false);
    setLimitMode("none");
    setTemplateId("");
    setCustomDraft(draftFromLimits(null));
    setLoginEnabled(false);
    setPassword("");
    setSaving(false);
    setError("");
    setResult(null);
    setCopied("");
  }, [isOpen, initialName]);

  function handleNameChange(value) {
    setName(value);
    if (!usernameTouched) setUsername(deriveUsername(value));
  }

  function handleLimitMode(mode) {
    setLimitMode(mode);
    if (mode === "template" && !templateId && templates?.length) {
      setTemplateId(templates[0].id);
    }
  }

  async function copyValue(value, key) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  const trimmedName = name.trim();
  const nameError = !trimmedName ? "Name is required" : trimmedName.length > 64 ? "Name must be at most 64 characters" : "";
  const usernameErr = usernameError(username);
  const passwordError = loginEnabled && (password.length < 8 || password.length > 200) ? "Password must be at least 8 characters" : "";
  const templateError = limitMode === "template"
    ? (!templateId ? "Select a template" : "")
    : "";
  const customValidation = validateDraft(customDraft);
  const customValid = limitMode !== "custom" || customValidation.ok;
  const canSubmit = !saving
    && !nameError
    && !usernameErr
    && !passwordError
    && !templateError
    && customValid;

  async function createAccount() {
    if (!canSubmit) return;
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: trimmedName,
        username: String(username || "").trim().toLowerCase(),
        createKey: !assignKey?.id,
        loginEnabled,
      };
      if (loginEnabled) payload.password = password;
      if (limitMode === "template") payload.templateId = templateId;
      if (limitMode === "custom") payload.limits = draftToPayload(customDraft);
      const res = await fetch("/api/access/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || body.error || "Failed to create account");
      const account = body.data?.account;
      const key = body.data?.key;
      if (assignKey?.id && account?.id) {
        const assignRes = await fetch(`/api/access/accounts/${account.id}/keys/assign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keyId: assignKey.id }),
        });
        if (!assignRes.ok) {
          const errBody = await assignRes.json().catch(() => ({}));
          throw new Error(errBody.message || errBody.error || "Account created, but the key could not be assigned");
        }
      }
      setResult({
        account,
        key,
        password: loginEnabled ? password : null,
        loginUrl: `${window.location.origin}/login`,
      });
      setCopied("");
      if (onCreated) onCreated();
    } catch (err) {
      setError(err.message || "Failed to create account");
    } finally {
      setSaving(false);
    }
  }

  const footer = result ? (
    <Button type="button" onClick={onClose}>Done</Button>
  ) : (
    <>
      <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
      <Button type="button" onClick={createAccount} loading={saving} disabled={!canSubmit}>Create account</Button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={result ? "Account created" : "New account"}
      size="full"
      footer={footer}
      closeOnOverlay={!result}
    >
      {result ? (
        <div className="flex flex-col gap-3">
          {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
          <div className="border border-w-10 bg-well p-3 flex flex-col gap-2">
            <p className="text-[13px] font-medium text-foreground">
              API key{result.key?.name ? ` for ${result.key.name}` : ""}
            </p>
            <p className="text-[12px] text-warning">
              Copy this key now. It is shown only once and cannot be viewed again.
            </p>
            {result.key?.key ? (
              <>
                <code className="text-[12px] font-mono text-foreground break-all bg-surface-2 px-2 py-1.5">
                  {result.key.key}
                </code>
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon={copied === "key" ? "check" : "content_copy"}
                    onClick={() => copyValue(result.key.key, "key")}
                  >
                    {copied === "key" ? "Copied" : "Copy key"}
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-[12px] text-muted">
                {assignKey?.name ? `Key "${assignKey.name}" was assigned to this account.` : "No key was created for this account."}
              </p>
            )}
          </div>

          {result.password ? (
            <div className="border border-w-10 bg-well p-3 flex flex-col gap-2">
              <p className="text-[13px] font-medium text-foreground">Dashboard login</p>
              <p className="text-[12px] text-warning">
                Copy the password now. It cannot be shown again.
              </p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
                <dt className="text-muted">URL</dt>
                <dd className="font-mono text-foreground break-all">{result.loginUrl}</dd>
                <dt className="text-muted">Username</dt>
                <dd className="font-mono text-foreground break-all">{result.account?.username}</dd>
                <dt className="text-muted">Password</dt>
                <dd className="font-mono text-foreground break-all">{result.password}</dd>
              </dl>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={copied === "login" ? "check" : "content_copy"}
                  onClick={() => copyValue(
                    `URL: ${result.loginUrl}\nUsername: ${result.account?.username}\nPassword: ${result.password}`,
                    "login"
                  )}
                >
                  {copied === "login" ? "Copied" : "Copy all"}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-3">
              <Input
                id="access-new-name"
                label="Name"
                required
                value={name}
                onChange={(event) => handleNameChange(event.target.value)}
                error={name ? nameError : ""}
                placeholder="Jane Doe"
                maxLength={64}
              />
              <Input
                id="access-new-username"
                label="Username"
                value={username}
                onChange={(event) => {
                  setUsernameTouched(true);
                  setUsername(event.target.value);
                }}
                error={username && usernameErr ? usernameErr : ""}
                hint="Used for dashboard login. Lowercase letters, digits, dot, underscore, hyphen."
                maxLength={32}
              />
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-[12px] font-medium text-muted">Limit</p>
              <SegmentedControl
                options={LIMIT_MODES}
                value={limitMode}
                onChange={handleLimitMode}
                size="sm"
              />
              {limitMode === "none" ? (
                <p className="text-[12px] text-muted">No spend cap. The account can spend without a limit.</p>
              ) : null}
              {limitMode === "template" ? (
                templates?.length ? (
                  <div className="grid grid-cols-1 gap-1.5">
                    {templates.map((template) => {
                      const selected = template.id === templateId;
                      return (
                        <button
                          key={template.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setTemplateId(template.id)}
                          className={`text-left border px-2.5 py-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${
                            selected
                              ? "border-w-24 bg-w-10"
                              : "border-w-10 bg-well hover:border-w-16 hover:bg-surface-2"
                          }`}
                        >
                          <span className="block text-[13px] font-medium text-foreground">{template.name}</span>
                          <span className="block text-[11px] text-muted">{limitsSummary(template.limits, catalog)}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[12px] text-muted">No templates yet. Use Custom or create a template below.</p>
                )
              ) : null}
              {templateError ? <p className="text-[11px] text-danger">{templateError}</p> : null}
            </div>
          </div>

          {limitMode === "custom" ? (
            <div className="flex flex-col gap-2">
              <p className="text-[12px] font-medium text-muted">Custom limits</p>
              <LimitEditor
                draft={customDraft}
                onChange={setCustomDraft}
                catalog={catalog}
                snapshot={null}
                disabled={saving}
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-2 border-t border-w-10 pt-3">
            <Toggle
              checked={loginEnabled}
              onChange={(value) => {
                setLoginEnabled(value);
                if (!value) setPassword("");
              }}
              label="Allow dashboard login"
              description="Optional. The account and API key work without login."
            />
            {loginEnabled ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Input
                  id="access-new-password"
                  label="Password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  error={password ? passwordError : ""}
                  hint="At least 8 characters."
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setPassword(randomPassword())}
                  className="sm:mb-[18px]"
                >
                  Generate
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
