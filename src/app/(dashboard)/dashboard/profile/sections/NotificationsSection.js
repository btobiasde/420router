"use client";

import { Button, Card, Toggle } from "@/shared/components/ui";
import { RoleIdEditor } from "../settingsSections";
import WebhookList from "../WebhookList";

const parseRoleList = (value) => String(value || "").split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean);

const MESSAGE_CLASS = "w-full border border-w-10 bg-well px-2.5 py-2 text-[13px] text-foreground placeholder:text-faint transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 focus:border-w-40 focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50";
const MESSAGE_HINT = "{summary} becomes one line per account. You can also write <@&roleId> here. The embed carries the details.";

function DiscordAlertsCard({ id, title, icon, toggleLabel, toggleText, form, setForm, status, loading, draft, setDraft, onAddRole, onRemoveRole, onSave, testEndpoint, emptyText, disabled }) {
  return (
    <Card id={id} className="flex h-full scroll-mt-24 flex-col">
      <div className="mb-4 flex items-center gap-3">
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">{icon}</span>
        </div>
        <h3 className="min-w-0 flex-1 text-[13px] font-medium tracking-tight">{title}</h3>
        <Toggle
          aria-label={title}
          checked={form.enabled}
          onChange={(enabled) => setForm((prev) => ({ ...prev, enabled }))}
          disabled={disabled}
        />
      </div>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-[13px] font-medium text-foreground">{toggleLabel}</p>
          <p className="w-full text-xs text-w-70">{toggleText}</p>
        </div>
        <WebhookList
          webhooks={form.webhooks}
          onChange={(webhooks) => setForm((prev) => ({ ...prev, webhooks }))}
          testEndpoint={testEndpoint}
          message={form.content}
          roleIds={form.roleIds}
          disabled={disabled}
          emptyText={emptyText}
        />
        <div className="flex flex-col gap-1">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Ping roles</span>
          <RoleIdEditor
            ids={parseRoleList(form.roleIds)}
            draft={draft}
            onDraft={setDraft}
            onAdd={onAddRole}
            onRemove={onRemoveRole}
            disabled={disabled}
          />
        </div>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Message</span>
          <textarea
            value={form.content}
            onChange={(e) => setForm((prev) => ({ ...prev, content: e.target.value }))}
            maxLength={1500}
            rows={3}
            disabled={disabled}
            className={MESSAGE_CLASS}
          />
          <span className="text-[11px] text-muted">{MESSAGE_HINT}</span>
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button type="button" variant="primary" loading={loading} onClick={onSave} disabled={disabled} className="w-full sm:w-auto">
            Save
          </Button>
          {status.message && (
            <p className={`text-xs ${status.type === "error" ? "text-danger" : "text-highlight"}`}>{status.message}</p>
          )}
        </div>
      </div>
    </Card>
  );
}

export default function NotificationsSection({
  loading,
  discordForm,
  setDiscordForm,
  discordStatus,
  discordLoading,
  discordRoleDraft,
  setDiscordRoleDraft,
  addDiscordRole,
  removeDiscordRole,
  saveDiscordAlerts,
  codexForm,
  setCodexForm,
  codexStatus,
  codexLoading,
  codexRoleDraft,
  setCodexRoleDraft,
  addCodexRole,
  removeCodexRole,
  saveCodexAlerts,
}) {
  return (
    <>
      <DiscordAlertsCard
        id="claude-discord-alerts"
        title="Claude Discord alerts"
        icon="campaign"
        toggleLabel="Notify on Claude resets"
        toggleText="Sends a message when a Claude weekly limit resets early or Claude grants a reset. All resets are also listed under Limits, History."
        form={discordForm}
        setForm={setDiscordForm}
        status={discordStatus}
        loading={discordLoading}
        draft={discordRoleDraft}
        setDraft={setDiscordRoleDraft}
        onAddRole={addDiscordRole}
        onRemoveRole={removeDiscordRole}
        onSave={saveDiscordAlerts}
        testEndpoint="/api/settings/claude-discord-test"
        emptyText="No webhook yet. Add one to receive Claude alerts."
        disabled={loading}
      />
      <DiscordAlertsCard
        id="codex-discord-alerts"
        title="Codex Discord alerts"
        icon="terminal"
        toggleLabel="Notify on Codex resets"
        toggleText="Sends a message when a Codex weekly limit resets early or the 5h window is cut short. Checked every 10 minutes. An empty webhook list uses the Claude webhooks."
        form={codexForm}
        setForm={setCodexForm}
        status={codexStatus}
        loading={codexLoading}
        draft={codexRoleDraft}
        setDraft={setCodexRoleDraft}
        onAddRole={addCodexRole}
        onRemoveRole={removeCodexRole}
        onSave={saveCodexAlerts}
        testEndpoint="/api/settings/codex-discord-test"
        emptyText="No own webhook. Codex alerts use the Claude webhooks."
        disabled={loading}
      />
    </>
  );
}
