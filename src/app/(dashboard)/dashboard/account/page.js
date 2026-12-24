"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Skeleton } from "@/shared/components/ui";
import useProviderNames from "@/shared/hooks/useProviderNames.js";
import { providerLabel as staticProviderLabel } from "@/lib/access/catalog.js";
import dynamic from "next/dynamic";
import {
  formatResetAt,
  formatUsd,
  pctOf,
  resetIn,
} from "../access/components/format.js";

const ConnectGuide = dynamic(() => import("./components/ConnectGuide"), { loading: () => <Skeleton className="h-64 w-full" /> });

function formatWhen(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function LimitMeter({ rule, providerDisplay }) {
  const pct = pctOf(rule.used, rule.amount);
  const period = rule.period || "month";
  const periodLabel = period.charAt(0).toUpperCase() + period.slice(1);
  const scopeLabel = rule.scope === "all"
    ? "Everything"
    : rule.scope === "provider"
      ? providerDisplay(rule.target)
      : rule.target;
  const resetsAt = rule.resetsAt;
  const barClass = pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-warning" : "bg-highlight";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3 text-[12px]">
        <span className="text-muted truncate">{scopeLabel} - {periodLabel.toLowerCase()}</span>
        <span className="font-mono text-foreground shrink-0">
          {formatUsd(rule.used)} / {formatUsd(rule.amount)}
        </span>
      </div>
      <div className="h-1.5 bg-surface-2 overflow-hidden">
        <div className={`h-full ${barClass}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      {resetsAt ? (
        <p className="text-[11px] text-muted">
          Resets {formatResetAt(resetsAt)} ({resetIn(resetsAt)})
        </p>
      ) : null}
    </div>
  );
}

export default function AccountPage() {
  const router = useRouter();
  const providerName = useProviderNames();
  const [me, setMe] = useState(null);
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [freshKey, setFreshKey] = useState("");
  const [revealed, setRevealed] = useState({});
  const [confirmRevoke, setConfirmRevoke] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async () => {
    const meRes = await fetch("/api/me", { cache: "no-store" });
    if (meRes.status === 401) {
      router.replace("/login");
      return;
    }
    const meBody = await meRes.json().catch(() => ({}));
    if (!meRes.ok) throw new Error(meBody.error || "Failed to load account");
    setMe(meBody);
    if (meBody.user?.role !== "user") {
      setKeys([]);
      return;
    }
    const keysRes = await fetch("/api/keys", { cache: "no-store" });
    if (keysRes.status === 401) {
      router.replace("/login");
      return;
    }
    const keysBody = await keysRes.json().catch(() => ({}));
    if (!keysRes.ok) throw new Error(keysBody.error || "Failed to load keys");
    setKeys(keysBody.keys || []);
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    load()
      .catch((err) => { if (!cancelled) setError(err.message || "Failed to load account"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [load]);

  async function createKey(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to create key");
      setFreshKey(data.key || "");
      setName("");
      setNotice("API key created. Copy it into your client.");
      await load();
    } catch (err) {
      setError(err.message || "Failed to create key");
    } finally {
      setSaving(false);
    }
  }

  async function revealKey(id) {
    setError("");
    if (revealed[id]) {
      setRevealed((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      return;
    }
    const res = await fetch(`/api/keys/${id}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Failed to reveal key");
      return;
    }
    setRevealed((current) => ({ ...current, [id]: data.key?.key || "" }));
  }

  async function revokeKey(id) {
    if (confirmRevoke !== id) {
      setConfirmRevoke(id);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/keys/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to revoke key");
      setConfirmRevoke("");
      setNotice("API key revoked");
      await load();
    } catch (err) {
      setError(err.message || "Failed to revoke key");
    } finally {
      setSaving(false);
    }
  }

  async function copyText(value) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Copied");
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to change password");
      setCurrentPassword("");
      setNewPassword("");
      setNotice("Password updated");
    } catch (err) {
      setError(err.message || "Failed to change password");
    } finally {
      setSaving(false);
    }
  }

  const user = me?.user;
  const isUser = user?.role === "user";
  const roleLabel = user?.role === "operator" ? "Operator" : "Admin";
  const rules = isUser ? (me?.rules || []) : [];
  const spend = me?.spend || { today: 0, week: 0, month: 0 };
  const limits = me?.limits || { rules: [], blocked: { providers: [], models: [] }, allowOnly: { providers: [], models: [] } };
  const blocked = me?.blocked || limits.blocked || { providers: [], models: [] };
  const allowOnly = me?.allowOnly || limits.allowOnly || { providers: [], models: [] };
  const providerDisplay = (id) => {
    if (!id) return "";
    const nodeName = providerName(id);
    if (nodeName && nodeName !== id) return nodeName;
    return staticProviderLabel(id);
  };
  const activeKeys = keys.filter((item) => item.isActive);
  const hiddenRevoked = keys.filter((item) => !item.isActive);
  const visibleKeys = showRevoked ? keys : activeKeys;
  const hasBlocked = (blocked.providers?.length || 0) + (blocked.models?.length || 0) > 0;
  const hasAllowOnly = (allowOnly.providers?.length || 0) + (allowOnly.models?.length || 0) > 0;

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <PageHeader
        title="Account"
        description="Manage your profile, API keys and dashboard password."
      />

      {loading ? (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="flex flex-col gap-3 border border-w-10 bg-surface p-4 xl:col-span-2">
              <Skeleton className="h-3 w-20" />
              <div className="grid grid-cols-3 gap-2">
                {[0, 1, 2].map((item) => (
                  <Skeleton key={item} className="h-12" />
                ))}
              </div>
              <Skeleton className="h-3 w-64 max-w-full" />
            </div>
            <div className="flex flex-col gap-3 border border-w-10 bg-surface p-4">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-3 w-40" />
            </div>
          </div>
          <div className="border border-w-10 bg-surface">
            <div className="flex h-11 items-center border-b border-w-8 px-4">
              <Skeleton className="h-3 w-24" />
            </div>
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex h-12 items-center gap-4 border-b border-w-5 px-4 last:border-b-0">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-48" />
                <Skeleton className="ml-auto h-3 w-20" />
              </div>
            ))}
          </div>
        </div>
      ) : (
      <div className="flex min-w-0 flex-col gap-6">
      {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-[12px] text-muted">{notice}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium text-foreground">{user?.displayName || user?.username || "Account"}</span>
        {isUser ? (
          <>
            <span className="text-[12px] font-mono text-muted">@{user?.username}</span>
            <Badge variant={user?.isActive ? "success" : "error"} size="sm" dot>
              {user?.isActive ? "Active" : "Disabled"}
            </Badge>
          </>
        ) : (
          <Badge variant="primary" size="sm" dot>{roleLabel}</Badge>
        )}
      </div>

      {isUser ? (
        <>
          <Card title="Limits" subtitle="Spend is measured in USD list-price cost across all your keys." icon="speed" className="min-w-0">
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    ["Today", spend.today || 0],
                    ["This week", spend.week || 0],
                    ["This month", spend.month || 0],
                  ].map(([label, value]) => (
                    <div key={label} className="border border-w-10 bg-well px-2.5 py-2">
                      <p className="text-[11px] text-muted">{label}</p>
                      <p className="text-[15px] font-mono text-foreground">{formatUsd(value)}</p>
                    </div>
                  ))}
                </div>

                {rules.length ? (
                  <div className="flex flex-col gap-3">
                    {rules.map((rule, index) => (
                      <LimitMeter key={`${rule.scope}-${rule.target}-${rule.period}-${index}`} rule={rule} providerDisplay={providerDisplay} />
                    ))}
                  </div>
                ) : (
                  <p className="text-[12px] text-muted">No spend limits on this account.</p>
                )}

                {hasBlocked ? (
                  <p className="text-[12px] text-muted">
                    Blocked
                    {blocked.providers?.length ? ` providers: ${blocked.providers.map(providerDisplay).join(", ")}` : ""}
                    {blocked.providers?.length && blocked.models?.length ? " ·" : ""}
                    {blocked.models?.length ? ` models: ${blocked.models.join(", ")}` : ""}
                  </p>
                ) : null}
                {hasAllowOnly ? (
                  <p className="text-[12px] text-muted">
                    Only allowed
                    {allowOnly.providers?.length ? ` providers: ${allowOnly.providers.map(providerDisplay).join(", ")}` : ""}
                    {allowOnly.providers?.length && allowOnly.models?.length ? " ·" : ""}
                    {allowOnly.models?.length ? ` models: ${allowOnly.models.join(", ")}` : ""}
                  </p>
                ) : null}
              </div>
            </Card>

          <Card title="API keys" subtitle={`${activeKeys.length} active`} icon="key" className="min-w-0">
            <div className="flex flex-col gap-3">
              <form onSubmit={createKey} className="flex flex-col sm:flex-row gap-2 sm:items-end">
                <Input label="Name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={64} className="flex-1" />
                <Button type="submit" loading={saving} disabled={!name.trim()}>Create key</Button>
              </form>

              {freshKey ? (
                <div className="bg-well border border-w-10 px-2.5 py-2 flex flex-col gap-2">
                  <p className="text-[12px] text-warning">
                    Copy this key into the client. You can reveal it again from the list.
                  </p>
                  <code className="text-[12px] font-mono text-foreground break-all">{freshKey}</code>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="secondary" onClick={() => copyText(freshKey)}>Copy</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setFreshKey("")}>Hide</Button>
                  </div>
                </div>
              ) : null}

              {activeKeys.length === 0 && !freshKey ? (
                <EmptyState
                  icon="vpn_key"
                  title="No API keys yet"
                  description="Create one, then paste it into Claude Code, Cursor, or Codex."
                />
              ) : null}

              {visibleKeys.length ? (
                <>
                  <div className="hidden sm:block overflow-x-auto border border-w-10">
                    <table className="ui-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Key</th>
                          <th>Created</th>
                          <th>Status</th>
                          <th className="text-right"><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleKeys.map((item) => (
                          <tr key={item.id}>
                            <td className="text-[13px] font-medium text-foreground">{item.name}</td>
                            <td>
                              <code className="text-[12px] font-mono text-w-70 break-all">{revealed[item.id] || item.key}</code>
                            </td>
                            <td className="font-mono text-[12px] text-muted whitespace-nowrap">{formatWhen(item.createdAt)}</td>
                            <td>
                              <Badge variant={item.isActive ? "success" : "neutral"} size="sm" dot>
                                {item.isActive ? "Active" : "Revoked"}
                              </Badge>
                            </td>
                            <td className="text-right">
                              <div className="inline-flex items-center gap-1">
                                {item.isActive ? (
                                  <Button type="button" size="sm" variant="ghost" onClick={() => revealKey(item.id)}>
                                    {revealed[item.id] ? "Hide" : "Reveal"}
                                  </Button>
                                ) : null}
                                {revealed[item.id] ? (
                                  <Button type="button" size="sm" variant="ghost" onClick={() => copyText(revealed[item.id])}>Copy</Button>
                                ) : null}
                                {item.isActive ? (
                                  <Button type="button" size="sm" variant="ghost" onClick={() => revokeKey(item.id)}>
                                    {confirmRevoke === item.id ? "Confirm" : "Revoke"}
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden flex flex-col gap-2">
                    {visibleKeys.map((item) => (
                      <article key={item.id} className="bg-well border border-w-10 px-2.5 py-2 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[13px] text-foreground truncate">{item.name}</p>
                          <Badge variant={item.isActive ? "success" : "default"} size="sm">
                            {item.isActive ? "Active" : "Revoked"}
                          </Badge>
                        </div>
                        <code className="text-[12px] font-mono text-muted break-all">{revealed[item.id] || item.key}</code>
                        {item.createdAt ? <p className="text-[11px] text-muted">{formatWhen(item.createdAt)}</p> : null}
                        <div className="flex flex-wrap gap-1">
                          {item.isActive ? (
                            <Button type="button" size="sm" variant="ghost" onClick={() => revealKey(item.id)}>
                              {revealed[item.id] ? "Hide" : "Reveal"}
                            </Button>
                          ) : null}
                          {revealed[item.id] ? (
                            <Button type="button" size="sm" variant="ghost" onClick={() => copyText(revealed[item.id])}>Copy</Button>
                          ) : null}
                          {item.isActive ? (
                            <Button type="button" size="sm" variant="ghost" onClick={() => revokeKey(item.id)}>
                              {confirmRevoke === item.id ? "Confirm" : "Revoke"}
                            </Button>
                          ) : null}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              ) : null}

              {hiddenRevoked.length ? (
                <button type="button" className="self-start text-[12px] text-muted hover:text-foreground" onClick={() => setShowRevoked((open) => !open)}>
                  {showRevoked ? "Hide revoked" : `Show revoked (${hiddenRevoked.length})`}
                </button>
              ) : null}
            </div>
          </Card>

          <ConnectGuide keys={keys} revealed={revealed} />
        </>
      ) : (
        <Card title="Profile" subtitle={`${roleLabel} account`} icon="person" className="min-w-0">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px] max-w-md">
            <dt className="text-muted">Username</dt>
            <dd className="font-mono text-foreground">{user?.username || "-"}</dd>
            <dt className="text-muted">Role</dt>
            <dd className="text-foreground">{roleLabel}</dd>
          </dl>
          <p className="mt-3 text-[12px] text-muted">{user?.role === "operator" ? "You can view usage, limits and combos and add providers." : "Client accounts and spend limits are on Access."}</p>
        </Card>
      )}

      <Card title="Password" subtitle={!isUser && user?.role === "admin" ? "This updates the dashboard password." : undefined} icon="lock" className="min-w-0">
        <form onSubmit={changePassword} className="flex flex-col gap-2 max-w-sm">
          <Input id="current-password" label="Current password" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
          <Input id="new-password" label="New password" hint="At least 8 characters" error={newPassword && newPassword.length < 8 ? "Use at least 8 characters" : ""} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={8} />
          <div>
            <Button type="submit" loading={saving} disabled={!currentPassword || newPassword.length < 8}>Update password</Button>
          </div>
        </form>
      </Card>
      </div>
      )}
    </div>
  );
}
