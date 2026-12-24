"use client";

import { useEffect, useState } from "react";
import { Button, Input, Modal, Select } from "@/shared/components/ui";
import { randomPassword, usernameError } from "./format.js";

const ROLE_OPTIONS = [
  { value: "user", label: "User" },
  { value: "operator", label: "Operator" },
  { value: "admin", label: "Admin" },
];
const ROLE_LABELS = { admin: "Admin", operator: "Operator", user: "User" };
const OPERATOR_HINT = "Can view usage, limits and combos and add providers. Cannot delete providers, change settings or create API keys.";

export default function NewUserModal({ isOpen, onClose, templates, onCreated }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("user");
  const [password, setPassword] = useState("");
  const [planId, setPlanId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setUsername("");
    setDisplayName("");
    setRole("user");
    setPassword("");
    setPlanId("");
    setSaving(false);
    setError("");
    setResult(null);
    setCopied("");
  }, [isOpen]);

  async function copyValue(value, key) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  const trimmedUsername = String(username || "").trim().toLowerCase();
  const usernameErr = usernameError(trimmedUsername);
  const displayNameErr = displayName.trim().length > 64 ? "Display name must be at most 64 characters" : "";
  const passwordRequired = role !== "user";
  const passwordErr = (passwordRequired && !password) || (password && (password.length < 8 || password.length > 200))
    ? "Password must be at least 8 characters"
    : "";
  const canSubmit = !saving && !usernameErr && !displayNameErr && !passwordErr;

  async function createUser() {
    if (!canSubmit) return;
    setSaving(true);
    setError("");
    try {
      const payload = {
        username: trimmedUsername,
        displayName: displayName.trim() || null,
        role,
      };
      if (password) payload.password = password;
      if (role === "user" && planId) payload.planId = planId;
      const res = await fetch("/api/access/users-admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || body.error || "Failed to create user");
      setResult({ user: body.data?.user, password: password || null });
      setCopied("");
      if (onCreated) onCreated();
    } catch (err) {
      setError(err.message || "Failed to create user");
    } finally {
      setSaving(false);
    }
  }

  const footer = result ? (
    <Button type="button" onClick={onClose}>Done</Button>
  ) : (
    <>
      <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
      <Button type="button" onClick={createUser} loading={saving} disabled={!canSubmit}>Create user</Button>
    </>
  );

  const templateOptions = [
    { value: "__none__", label: "No template" },
    ...(templates || []).map((template) => ({ value: template.id, label: template.name })),
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={result ? "User created" : "New user"}
      size="full"
      footer={footer}
      closeOnOverlay={!result}
    >
      {result ? (
        <div className="flex flex-col gap-3">
          {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
          <div className="border border-w-10 bg-well p-3 flex flex-col gap-2">
            <p className="text-[13px] font-medium text-foreground">Account</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-muted">Username</dt>
              <dd className="font-mono text-foreground break-all">{result.user?.username}</dd>
              <dt className="text-muted">Role</dt>
              <dd className="text-foreground">{ROLE_LABELS[result.user?.role] || "User"}</dd>
            </dl>
          </div>
          {result.password ? (
            <div className="border border-w-10 bg-well p-3 flex flex-col gap-2">
              <p className="text-[13px] font-medium text-foreground">Dashboard login</p>
              <p className="text-[12px] text-muted">
                Copy the password now. It is shown only once and cannot be viewed again.
              </p>
              <code className="text-[12px] font-mono text-foreground break-all bg-surface-2 px-2 py-1.5">
                {result.password}
              </code>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={copied === "password" ? "check" : "content_copy"}
                  onClick={() => copyValue(result.password, "password")}
                >
                  {copied === "password" ? "Copied" : "Copy password"}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              id="users-new-username"
              label="Username"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              error={username ? usernameErr : ""}
              hint="Used for dashboard login. Lowercase letters, digits, dot, underscore, hyphen."
              maxLength={32}
            />
            <Input
              id="users-new-display-name"
              label="Display name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              error={displayName ? displayNameErr : ""}
              placeholder="Jane Doe"
              maxLength={64}
            />
            <Select
              id="users-new-role"
              label="Role"
              options={ROLE_OPTIONS}
              value={role}
              onChange={(event) => setRole(event.target.value)}
              placeholder="Select a role"
            />
            {role === "user" ? (
              <Select
                id="users-new-template"
                label="Template"
                options={templateOptions}
                value={planId || "__none__"}
                onChange={(event) => setPlanId(event.target.value === "__none__" ? "" : event.target.value)}
                placeholder="No template"
                disabled={!!saving || !templateOptions.length}
              />
            ) : (
              <p className="text-[12px] text-muted self-end pb-2">{role === "operator" ? OPERATOR_HINT : "Admins have no spend limits."}</p>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t border-w-10 pt-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                id="users-new-password"
                label="Password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                error={password || passwordRequired ? passwordErr : ""}
                hint={passwordRequired
                  ? "Required for this role. At least 8 characters."
                  : "Optional. A password enables dashboard login. At least 8 characters."}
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
          </div>
        </div>
      )}
    </Modal>
  );
}
