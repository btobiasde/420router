"use client";

import { useEffect, useState } from "react";
import { Button, Modal, Select, Skeleton } from "@/shared/components/ui";

const EXPIRY_OPTIONS = [
  { value: "never", label: "Never" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];

function formatWhen(iso) {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

async function requestJson(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

function MetaRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-3 text-[12px]">
      <span className="text-muted">{label}</span>
      <span className="font-mono text-foreground">{value}</span>
    </div>
  );
}

export default function ShareLinkModal({ isOpen, onClose, apiKey }) {
  const [loading, setLoading] = useState(false);
  const [link, setLink] = useState(null);
  const [createdUrl, setCreatedUrl] = useState("");
  const [expiry, setExpiry] = useState("never");
  const [confirmingNew, setConfirmingNew] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen || !apiKey?.id) return undefined;
    let cancelled = false;
    setLoading(true);
    setLink(null);
    setCreatedUrl("");
    setExpiry("never");
    setConfirmingNew(false);
    setBusy("");
    setError("");
    setCopied(false);
    requestJson(`/api/access/share-links?apiKeyId=${encodeURIComponent(apiKey.id)}`)
      .then((body) => {
        if (!cancelled) setLink(body.data?.link || null);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Failed to load share link");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [isOpen, apiKey?.id]);

  if (!isOpen || !apiKey) return null;

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
      setError("");
    } catch {
      setError("Copy failed");
    }
  }

  async function createLink() {
    if (busy) return;
    setBusy("create");
    setError("");
    try {
      const body = await requestJson("/api/access/share-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKeyId: apiKey.id,
          expiresInDays: expiry === "never" ? null : Number(expiry),
        }),
      });
      const data = body.data || {};
      setCreatedUrl(data.url || "");
      setLink({
        id: data.id,
        createdAt: new Date().toISOString(),
        expiresAt: data.expiresAt || null,
        lastUsedAt: null,
      });
      setConfirmingNew(false);
      setCopied(false);
    } catch (err) {
      setError(err.message || "Failed to create share link");
    } finally {
      setBusy("");
    }
  }

  async function revokeLink() {
    if (!link?.id || busy) return;
    setBusy("revoke");
    setError("");
    try {
      await requestJson(`/api/access/share-links/${encodeURIComponent(link.id)}`, { method: "DELETE" });
      setLink(null);
      setCreatedUrl("");
      setConfirmingNew(false);
      setCopied(false);
    } catch (err) {
      setError(err.message || "Failed to revoke share link");
    } finally {
      setBusy("");
    }
  }

  function expiryPicker() {
    return (
      <div className="flex flex-col gap-2">
        <Select
          label="Link expires"
          options={EXPIRY_OPTIONS}
          value={expiry}
          onChange={(event) => setExpiry(event.target.value)}
          placeholder="Never"
          disabled={!!busy}
        />
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" loading={busy === "create"} disabled={!!busy} onClick={createLink}>
            Create link
          </Button>
          {confirmingNew ? (
            <Button type="button" size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirmingNew(false)}>
              Cancel
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Share link - ${apiKey.name || "API key"}`} size="sm">
      <div className="flex flex-col gap-3">
        {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}

        {loading ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5 border border-w-10 bg-surface-2 p-3">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center justify-between gap-3">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-3 w-24" />
                </div>
              ))}
            </div>
            <Skeleton className="h-7 w-32" />
          </div>
        ) : createdUrl ? (
          <div className="flex flex-col gap-2 border border-w-10 bg-surface-2 p-3">
            <p className="text-[12px] text-foreground">
              Anyone with this link can see usage and regenerate the key. It is shown only once.
            </p>
            <code className="text-[11px] font-mono text-foreground break-all">{createdUrl}</code>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={copied ? "check" : "content_copy"}
                onClick={copyUrl}
              >
                {copied ? "Copied" : "Copy link"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : link ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5 border border-w-10 bg-surface-2 p-3">
              <MetaRow label="Created" value={formatWhen(link.createdAt)} />
              <MetaRow label="Last used" value={formatWhen(link.lastUsedAt)} />
              <MetaRow label="Expires" value={formatWhen(link.expiresAt)} />
            </div>
            {confirmingNew ? (
              <div className="flex flex-col gap-2">
                <p className="text-[12px] text-muted">
                  Creating a new link revokes the current link immediately.
                </p>
                {expiryPicker()}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!!busy}
                  onClick={() => setConfirmingNew(true)}
                >
                  Create new link
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  loading={busy === "revoke"}
                  disabled={!!busy}
                  onClick={revokeLink}
                >
                  Revoke
                </Button>
              </div>
            )}
          </div>
        ) : (
          expiryPicker()
        )}
      </div>
    </Modal>
  );
}
