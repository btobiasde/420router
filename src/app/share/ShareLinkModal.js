"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Button, Modal, Select, Skeleton } from "@/shared/components/ui";
import { formatAgo } from "@/shared/utils/format";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

const LINKS_API = "/api/access/share-links";
const NEVER = "never";
const EXPIRY_OPTIONS = [
  { value: NEVER, label: "Never" },
  { value: "7", label: "In 7 days" },
  { value: "30", label: "In 30 days" },
  { value: "90", label: "In 90 days" },
];
const CONFIRM = {
  replace: { text: "The current link stops working at once and a new one is created.", action: "Create new link" },
  revoke: { text: "The link stops working at once. This cannot be undone.", action: "Revoke link" },
};

const toDays = (value) => (value === NEVER ? null : Number(value));

function formatDay(iso) {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

async function requestData(url, { method = "GET", body } = {}) {
  const res = await fetch(url, {
    method,
    cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.message || payload.error || "Request failed");
  return payload.data || {};
}

function MetaRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-3 text-[12px]">
      <span className="text-muted">{label}</span>
      <span className="font-mono text-foreground">{value}</span>
    </div>
  );
}

MetaRow.propTypes = { label: PropTypes.string.isRequired, value: PropTypes.string.isRequired };

function ShareLinkBody({ apiKeyId, onChanged }) {
  const [loading, setLoading] = useState(true);
  const [link, setLink] = useState(null);
  const [url, setUrl] = useState("");
  const [expiry, setExpiry] = useState(NEVER);
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { link: current } = await requestData(`${LINKS_API}?apiKeyId=${encodeURIComponent(apiKeyId)}`);
        const shown = current?.canReveal ? await requestData(`${LINKS_API}/${encodeURIComponent(current.id)}/url`) : null;
        if (cancelled) return;
        setLink(current || null);
        setUrl(shown?.url || "");
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [apiKeyId]);

  async function run(name, action) {
    if (busy) return;
    setBusy(name);
    setError("");
    try {
      await action();
      setConfirming("");
      onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const createLink = () => run("create", async () => {
    const created = await requestData(LINKS_API, { method: "POST", body: { apiKeyId, expiresInDays: toDays(expiry) } });
    setUrl(created.url);
    setLink({ id: created.id, createdAt: new Date().toISOString(), expiresAt: created.expiresAt, lastUsedAt: null, canReveal: true });
  });

  const revokeLink = () => run("revoke", async () => {
    await requestData(`${LINKS_API}/${encodeURIComponent(link.id)}`, { method: "DELETE" });
    setLink(null);
    setUrl("");
  });

  const changeExpiry = (value) => run("expiry", async () => {
    const data = await requestData(`${LINKS_API}/${encodeURIComponent(link.id)}`, { method: "PATCH", body: { expiresInDays: toDays(value) } });
    setLink(data.link);
  });

  if (loading) {
    return (
      <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading share link">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}

      {link ? (
        <>
          {url ? (
            <div className="flex flex-col gap-2">
              <code className="break-all border border-w-10 bg-well px-2.5 py-2 font-mono text-[12px] leading-5 text-foreground">{url}</code>
              <div className="flex items-center gap-2">
                <Button size="sm" icon={copied === "url" ? "check" : "content_copy"} onClick={() => copy(url, "url")}>
                  {copied === "url" ? "Copied" : "Copy link"}
                </Button>
                <Button size="sm" variant="secondary" icon="open_in_new" onClick={() => window.open(url, "_blank", "noopener,noreferrer")}>
                  Open
                </Button>
              </div>
              <p className="text-[12px] text-muted">Anyone with this link can see usage, reveal the key and regenerate it.</p>
            </div>
          ) : (
            <p className="border border-w-10 bg-well px-3 py-2.5 text-[12px] text-w-70">
              This link was created before links could be shown again. It appears here after it has been opened once, or you can create a new one.
            </p>
          )}

          <div className="flex flex-col gap-2 border-t border-w-10 pt-4">
            <MetaRow label="Created" value={formatDay(link.createdAt)} />
            <MetaRow label="Last opened" value={link.lastUsedAt ? formatAgo(link.lastUsedAt) : "Never"} />
            <MetaRow label="Expires" value={formatDay(link.expiresAt)} />
            <Select
              aria-label="Change expiry"
              placeholder={busy === "expiry" ? "Saving..." : "Change expiry"}
              options={EXPIRY_OPTIONS}
              value=""
              onChange={(event) => changeExpiry(event.target.value)}
              disabled={!!busy}
              className="mt-1"
            />
          </div>

          <div className="flex flex-col gap-3 border-t border-w-10 pt-4">
            {confirming ? <p className="text-[12px] text-w-70">{CONFIRM[confirming].text}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              {confirming ? (
                <>
                  <Button
                    size="sm"
                    variant={confirming === "revoke" ? "danger" : "primary"}
                    loading={busy === "create" || busy === "revoke"}
                    onClick={confirming === "revoke" ? revokeLink : createLink}
                  >
                    {CONFIRM[confirming].action}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirming("")}>Cancel</Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="ghost" icon="refresh" disabled={!!busy} onClick={() => setConfirming("replace")}>New link</Button>
                  <Button size="sm" variant="ghost" icon="link_off" disabled={!!busy} onClick={() => setConfirming("revoke")}>Revoke</Button>
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <p className="text-[13px] text-w-70">
            Create a page with usage, charts and limits for this key. Anyone with the link can also reveal and regenerate the key.
          </p>
          <Select label="Link expires" options={EXPIRY_OPTIONS} value={expiry} onChange={(event) => setExpiry(event.target.value)} disabled={!!busy} />
          <Button size="sm" icon="link" loading={busy === "create"} onClick={createLink} className="self-start">Create link</Button>
        </>
      )}
    </div>
  );
}

ShareLinkBody.propTypes = { apiKeyId: PropTypes.string.isRequired, onChanged: PropTypes.func };

export default function ShareLinkModal({ isOpen, onClose, apiKey, onChanged }) {
  if (!isOpen || !apiKey) return null;
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Share link - ${apiKey.name || "API key"}`} size="sm">
      <ShareLinkBody key={apiKey.id} apiKeyId={apiKey.id} onChanged={onChanged} />
    </Modal>
  );
}

ShareLinkModal.propTypes = {
  isOpen: PropTypes.bool,
  onClose: PropTypes.func.isRequired,
  apiKey: PropTypes.object,
  onChanged: PropTypes.func,
};
