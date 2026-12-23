"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, ConfirmModal, EmptyState, Input, Pagination, Skeleton } from "@/shared/components/ui";
import RowMenu from "@/shared/components/RowMenu";
import { formatAgo } from "@/shared/utils/format";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useNotificationStore } from "@/store/notificationStore";

const PAGE_SIZE = 10;
const STATUS = {
  active: { label: "Active", variant: "success" },
  paused: { label: "Key paused", variant: "warning" },
  expired: { label: "Expired", variant: "neutral" },
  revoked: { label: "Revoked", variant: "neutral" },
};

const isUsable = (item) => item.status === "active" || item.status === "paused";

function formatDay(iso) {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export default function ShareLinksPanel({ items, status, onReload, onManage }) {
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [page, setPage] = useState(1);
  const [revoking, setRevoking] = useState(null);
  const [busy, setBusy] = useState(false);
  const { copied, copy } = useCopyToClipboard();
  const notify = useNotificationStore();

  if (status === "loading") {
    return (
      <div className="flex flex-col gap-px border border-w-10 bg-w-10" role="status" aria-busy="true" aria-label="Loading share links">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex h-12 items-center gap-6 bg-surface px-4">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-4 w-16" />
            <Skeleton className="ml-auto h-3 w-24" />
          </div>
        ))}
      </div>
    );
  }
  if (status === "error") {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
        Share links could not be loaded.
        <Button size="xs" variant="secondary" onClick={onReload}>Retry</Button>
      </div>
    );
  }

  const inactiveCount = items.filter((item) => !isUsable(item)).length;
  const base = showInactive ? items : items.filter(isUsable);
  const needle = query.trim().toLowerCase();
  const matches = needle ? base.filter((item) => `${item.keyName} ${item.ownerName || ""}`.toLowerCase().includes(needle)) : base;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(matches.length / PAGE_SIZE)));
  const rows = matches.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const copyLink = async (item) => {
    try {
      const res = await fetch(`/api/access/share-links/${encodeURIComponent(item.id)}/url`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || "Link could not be copied");
      copy(body.data.url, item.id);
      notify.success("Link copied");
    } catch (error) {
      notify.error(error.message);
    }
  };

  const revoke = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/access/share-links/${encodeURIComponent(revoking.id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      notify.success("Link revoked");
      setRevoking(null);
    } catch {
      notify.error("Link could not be revoked");
    } finally {
      setBusy(false);
      onReload();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {base.length > PAGE_SIZE || needle ? (
        <Input
          icon="search"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setPage(1); }}
          placeholder="Search key or account..."
          aria-label="Search share links"
          className="w-full sm:w-64"
        />
      ) : null}

      {rows.length ? (
        <div className="overflow-x-auto border border-w-10 bg-surface">
          <table className="ui-table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Status</th>
                <th>Last opened</th>
                <th>Created</th>
                <th>Expires</th>
                <th className="text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td className="min-w-[180px]">
                    <span className="block text-[13px] font-medium text-foreground">{item.keyName}</span>
                    {item.ownerName ? <span className="block text-[12px] text-muted">{item.ownerName}</span> : null}
                  </td>
                  <td><Badge variant={STATUS[item.status].variant} dot>{STATUS[item.status].label}</Badge></td>
                  <td className="whitespace-nowrap font-mono text-[12px] text-w-70">{item.lastUsedAt ? formatAgo(item.lastUsedAt) : "Never"}</td>
                  <td className="whitespace-nowrap font-mono text-[12px] text-w-70">{formatDay(item.createdAt)}</td>
                  <td className="whitespace-nowrap font-mono text-[12px] text-w-70">{formatDay(item.expiresAt)}</td>
                  <td className="text-right">
                    {isUsable(item) ? (
                      <RowMenu
                        label={`Actions for the link of ${item.keyName}`}
                        items={[
                          item.canReveal && { label: copied === item.id ? "Copied" : "Copy link", icon: copied === item.id ? "check" : "content_copy", onClick: () => copyLink(item) },
                          { label: "View and edit", icon: "link", onClick: () => onManage({ id: item.apiKeyId, name: item.keyName }) },
                          { label: "Revoke", icon: "link_off", danger: true, onClick: () => setRevoking(item) },
                        ]}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          icon="link"
          title={needle ? "No matching links" : "No active share links"}
          description={needle ? `No links match "${query.trim()}".` : "Open the menu of an API key and choose Share link. The page shows usage, charts and limits of that key."}
        />
      )}

      {matches.length > PAGE_SIZE ? (
        <Pagination currentPage={currentPage} pageSize={PAGE_SIZE} totalItems={matches.length} onPageChange={setPage} />
      ) : null}
      {inactiveCount ? (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => { setShowInactive((value) => !value); setPage(1); }}>
          {showInactive ? "Hide inactive" : `Show inactive (${inactiveCount})`}
        </Button>
      ) : null}

      <ConfirmModal
        isOpen={!!revoking}
        onClose={() => { if (!busy) setRevoking(null); }}
        onConfirm={revoke}
        title="Revoke share link"
        message={`The link for "${revoking?.keyName || ""}" stops working at once. The API key itself keeps working.`}
        confirmText="Revoke link"
        loading={busy}
      />
    </div>
  );
}

ShareLinksPanel.propTypes = {
  items: PropTypes.array.isRequired,
  status: PropTypes.oneOf(["loading", "ready", "error", "hidden"]).isRequired,
  onReload: PropTypes.func.isRequired,
  onManage: PropTypes.func.isRequired,
};
