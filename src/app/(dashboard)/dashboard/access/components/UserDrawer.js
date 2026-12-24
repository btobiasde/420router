"use client";

import { useEffect, useState } from "react";
import { Badge, Button, ConfirmModal, Input, Select, Toggle } from "@/shared/components/ui";
import Drawer from "@/shared/components/Drawer";
import LimitEditor from "./LimitEditor.js";
import {
  draftFromLimits,
  draftToPayload,
  randomPassword,
  usernameError,
  validateDraft,
} from "./format.js";

const ROLE_OPTIONS = [
  { value: "user", label: "User" },
  { value: "operator", label: "Operator" },
  { value: "admin", label: "Admin" },
];
const ROLE_LABELS = { admin: "Admin", operator: "Operator", user: "User" };
const OPERATOR_HINT = "Can view usage, limits and combos and add providers. Cannot delete providers, change settings or create API keys.";
const DISCORD_ID_RE = /^\d{15,21}$/;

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

export default function UserDrawer({
  user,
  isOpen,
  onClose,
  templates,
  catalog,
  onRefresh,
  onDeleted,
  onManageKeys,
}) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("user");
  const [limitsDraft, setLimitsDraft] = useState(() => draftFromLimits(null));
  const [passwordDraft, setPasswordDraft] = useState("");
  const [justSetPassword, setJustSetPassword] = useState("");
  const [discordDraft, setDiscordDraft] = useState("");
  const [copied, setCopied] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!user || !isOpen) return;
    setUsername(user.username || "");
    setDisplayName(user.displayName || "");
    setRole(user.role || "user");
    setLimitsDraft(draftFromLimits(user.limits));
    setDiscordDraft(user.discordId || "");
    setBusy("");
    setError("");
  }, [user?.id, user?.updatedAt, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setPasswordDraft("");
    setJustSetPassword("");
    setCopied("");
    setNotice("");
    setConfirmDelete(false);
  }, [user?.id, isOpen]);

  if (!isOpen || !user) return null;

  const isAdmin = role === "admin";
  const isPlainUser = role === "user";
  const limitsValidation = validateDraft(limitsDraft);
  const usernameErr = usernameError(username);
  const displayNameErr = displayName.trim().length > 64 ? "Display name must be at most 64 characters" : "";
  const trimmedDiscord = discordDraft.trim();
  const discordErr = trimmedDiscord && !DISCORD_ID_RE.test(trimmedDiscord) ? "Discord ID must be 15-21 digits" : "";
  const passwordErr = passwordDraft && (passwordDraft.length < 8 || passwordDraft.length > 200)
    ? "Password must be at least 8 characters"
    : "";
  const profileChanged = username.trim().toLowerCase() !== (user.username || "")
    || displayName.trim() !== (user.displayName || "")
    || role !== user.role;
  const canSaveProfile = profileChanged && !usernameErr && !displayNameErr && !busy;
  const discordChanged = trimmedDiscord !== (user.discordId || "");
  const canSaveDiscord = discordChanged && !discordErr && !busy;

  async function copyValue(value, key) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  async function patchUser(payload, token) {
    setBusy(token);
    setError("");
    setNotice("");
    try {
      const body = await requestJson(`/api/access/users-admin/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await onRefresh();
      return body.data?.user || null;
    } finally {
      setBusy("");
    }
  }

  async function saveProfile() {
    if (!canSaveProfile) return;
    try {
      await patchUser({
        username: username.trim().toLowerCase(),
        displayName: displayName.trim() || null,
        role,
      }, "profile");
      setNotice("Profile saved.");
    } catch (err) {
      setError(err.message || "Failed to save profile");
    }
  }

  async function applyTemplate(value) {
    if (busy) return;
    try {
      await patchUser({ planId: value || null }, "template");
      setNotice(value ? "Template applied." : "Template cleared.");
    } catch (err) {
      setError(err.message || "Failed to apply template");
    }
  }

  async function saveLimits() {
    if (!limitsValidation.ok || busy || isAdmin) return;
    try {
      await patchUser({ limits: draftToPayload(limitsDraft) }, "limits");
      setNotice("Limits saved.");
    } catch (err) {
      setError(err.message || "Failed to save limits");
    }
  }

  async function resetPassword() {
    if (!passwordDraft || passwordErr || busy) return;
    const saved = passwordDraft;
    try {
      await patchUser({ password: saved }, "password");
      setPasswordDraft("");
      setJustSetPassword(saved);
      setNotice("Password reset. Existing sessions were signed out.");
    } catch (err) {
      setError(err.message || "Failed to reset password");
    }
  }

  async function saveDiscord() {
    if (!canSaveDiscord) return;
    try {
      await patchUser({ discordId: trimmedDiscord || null }, "discord");
      setNotice(trimmedDiscord ? "Discord ID saved." : "Discord ID cleared.");
    } catch (err) {
      setError(err.message || "Failed to save Discord ID");
    }
  }

  async function toggleActive() {
    if (busy) return;
    try {
      await patchUser({ isActive: !user.isActive }, "active");
      setNotice(user.isActive ? "User locked. Existing sessions were signed out and API keys are rejected." : "User unlocked.");
    } catch (err) {
      setError(err.message || "Failed to update status");
    }
  }

  async function toggleLogin() {
    if (busy || isAdmin) return;
    try {
      await patchUser({ loginEnabled: !user.loginEnabled }, "login");
      setNotice(user.loginEnabled ? "Dashboard login disabled." : "Dashboard login enabled.");
    } catch (err) {
      setError(err.message || "Failed to update login");
    }
  }

  async function deleteUser() {
    if (busy) return;
    setBusy("delete");
    setError("");
    try {
      await requestJson(`/api/access/users-admin/${user.id}`, { method: "DELETE" });
      setConfirmDelete(false);
      if (onDeleted) onDeleted(user);
      onClose();
    } catch (err) {
      setError(err.message || "Failed to delete user");
      setConfirmDelete(false);
    } finally {
      setBusy("");
    }
  }

  const templateOptions = [
    { value: "__none__", label: "No template" },
    ...(templates || []).map((template) => ({ value: template.id, label: template.name })),
  ];

  return (
    <>
      <Drawer isOpen={isOpen} onClose={onClose} title={user.displayName || user.username} width="lg">
        <div className="flex flex-col gap-4">
          {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
          {notice ? <p role="status" className="text-[12px] text-muted">{notice}</p> : null}

          <Section title="Profile">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-medium text-foreground">{user.displayName || user.username}</span>
              <span className="text-[12px] font-mono text-muted">@{user.username}</span>
              <Badge variant={user.role === "admin" ? "primary" : "default"} size="sm">
                {ROLE_LABELS[user.role] || "User"}
              </Badge>
              <Badge variant={user.isActive ? "success" : "default"} size="sm">
                {user.isActive ? "Active" : "Locked"}
              </Badge>
              {user.discordId ? <Badge variant="primary" size="sm">Discord linked</Badge> : null}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                id="users-drawer-username"
                label="Username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                error={username ? usernameErr : ""}
                maxLength={32}
              />
              <Input
                id="users-drawer-display-name"
                label="Display name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                error={displayName ? displayNameErr : ""}
                maxLength={64}
              />
              <Select
                id="users-drawer-role"
                label="Role"
                options={ROLE_OPTIONS}
                value={role}
                onChange={(event) => setRole(event.target.value)}
                placeholder="Select a role"
              />
              {isPlainUser ? (
                <Select
                  id="users-drawer-template"
                  label="Template"
                  options={templateOptions}
                  value={user.planId || "__none__"}
                  onChange={(event) => applyTemplate(event.target.value === "__none__" ? "" : event.target.value)}
                  placeholder="No template"
                  disabled={!!busy || !templateOptions.length}
                />
              ) : null}
            </div>
            {role === "operator" ? <p className="text-[11px] text-muted">{OPERATOR_HINT}</p> : null}
            {isAdmin ? <p className="text-[11px] text-muted">Admins have no spend limits and can always sign in.</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={saveProfile}
                loading={busy === "profile"}
                disabled={!canSaveProfile}
              >
                Save profile
              </Button>
              {isPlainUser ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon="key"
                  disabled={!!busy}
                  onClick={() => onManageKeys && onManageKeys(user)}
                >
                  Manage keys
                </Button>
              ) : null}
            </div>
          </Section>

          {isPlainUser ? (
            <Section title="Limits" subtitle="Spend is measured in USD list-price cost across all keys of this user.">
              <LimitEditor
                draft={limitsDraft}
                onChange={setLimitsDraft}
                catalog={catalog}
                snapshot={null}
                disabled={!!busy}
              />
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  onClick={saveLimits}
                  loading={busy === "limits"}
                  disabled={!limitsValidation.ok || !!busy}
                >
                  Save limits
                </Button>
                {!limitsValidation.ok ? <span className="text-[11px] text-danger">Fix the highlighted rules to save.</span> : null}
              </div>
            </Section>
          ) : null}

          <Section title="Password" subtitle="Resetting signs out existing sessions.">
            {justSetPassword ? (
              <div className="border border-w-10 bg-surface p-2.5 flex flex-col gap-1.5">
                <p className="text-[11px] text-muted">New password saved. It is shown only once.</p>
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
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                id="users-drawer-password"
                label="New password"
                type="text"
                autoComplete="new-password"
                value={passwordDraft}
                onChange={(event) => setPasswordDraft(event.target.value)}
                error={passwordDraft ? passwordErr : ""}
                hint="At least 8 characters. Resetting enables dashboard login."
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
            {passwordDraft && !passwordErr ? (
              <div className="border border-w-10 bg-surface p-2.5 flex flex-col gap-1.5">
                <p className="text-[11px] text-muted">Copy this password before saving. It cannot be shown again.</p>
                <div className="flex items-center gap-2">
                  <code className="text-[12px] font-mono text-foreground break-all flex-1">{passwordDraft}</code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon={copied === "draft" ? "check" : "content_copy"}
                    onClick={() => copyValue(passwordDraft, "draft")}
                  >
                    {copied === "draft" ? "Copied" : "Copy"}
                  </Button>
                </div>
              </div>
            ) : null}
            <div>
              <Button
                type="button"
                icon="key"
                loading={busy === "password"}
                disabled={!passwordDraft || !!passwordErr || !!busy}
                onClick={resetPassword}
              >
                Reset password
              </Button>
            </div>
          </Section>

          <Section title="Discord" subtitle="Link a Discord account for Discord sign-in.">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                id="users-drawer-discord"
                label="Discord ID"
                value={discordDraft}
                onChange={(event) => setDiscordDraft(event.target.value.replace(/\D/g, "").slice(0, 21))}
                error={discordDraft ? discordErr : ""}
                hint="15-21 digits. Leave empty to unlink."
                inputMode="numeric"
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                loading={busy === "discord"}
                disabled={!canSaveDiscord}
                onClick={saveDiscord}
                className="sm:mb-[1px]"
              >
                Save Discord ID
              </Button>
            </div>
          </Section>

          <Section title="Access">
            <Toggle
              checked={user.isActive}
              onChange={toggleActive}
              disabled={!!busy}
              label={user.isActive ? "Account active" : "Account locked"}
              description="Locked users cannot sign in and their API keys are rejected."
            />
            {isAdmin ? (
              <Toggle
                checked
                onChange={() => {}}
                disabled
                label="Allow dashboard login"
                description="Admins can always sign in."
              />
            ) : (
              <Toggle
                checked={!!user.loginEnabled}
                onChange={toggleLogin}
                disabled={!!busy}
                label="Allow dashboard login"
                description="Requires a password. Turn off to block dashboard sign-in while keeping API keys."
              />
            )}
          </Section>

          <Section title="Danger zone">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button
                type="button"
                variant={user.isActive ? "secondary" : "primary"}
                loading={busy === "active"}
                disabled={!!busy}
                onClick={toggleActive}
              >
                {user.isActive ? "Lock user" : "Unlock user"}
              </Button>
              <Button
                type="button"
                variant="danger"
                icon="delete"
                disabled={!!busy}
                onClick={() => setConfirmDelete(true)}
              >
                Delete user
              </Button>
            </div>
            <p className="text-[11px] text-muted">
              Deleting deactivates and detaches all API keys of this user. This cannot be undone.
            </p>
          </Section>
        </div>
      </Drawer>

      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteUser}
        title="Delete user"
        message={`Delete ${user.displayName || user.username}? All API keys owned by this user are deactivated and detached. This cannot be undone.`}
        confirmText="Delete user"
        loading={busy === "delete"}
      />
    </>
  );
}
