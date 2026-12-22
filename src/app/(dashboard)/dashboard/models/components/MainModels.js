"use client";

import { Badge, Button, Card, EmptyState } from "@/shared/components/ui";
import CopyId from "./CopyId";
import PinButton from "./PinButton";
import { formatContext, formatDate, formatPrice } from "./modelFormat";

function Fact({ label, value }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">{label}</dt>
      <dd className="truncate font-mono text-[12px] text-w-90" title={value}>{value}</dd>
    </div>
  );
}

function ModelTile({ entry, onTogglePin, saving }) {
  return (
    <li className="flex min-w-0 flex-col gap-3 border-b border-r border-w-10 p-4">
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-foreground" title={entry.name}>{entry.name}</p>
          <p className="truncate text-[12px] text-muted">{entry.providerName || "Unknown provider"}</p>
        </div>
        {entry.isNew ? <Badge variant="highlight" size="sm">New</Badge> : null}
        {entry.unavailable ? <Badge variant="warning" size="sm">Unavailable</Badge> : null}
        <PinButton entry={entry} onTogglePin={onTogglePin} disabled={saving} />
      </div>
      <CopyId id={entry.id} />
      <dl className="grid grid-cols-[1fr_1.6fr_1.2fr] gap-2">
        <Fact label="Context" value={formatContext(entry.context)} />
        <Fact label="In / out 1M" value={formatPrice(entry.price)} />
        <Fact label="Released" value={formatDate(entry.releaseDate)} />
      </dl>
    </li>
  );
}

export default function MainModels({ entries, source, onTogglePin, onReset, saving }) {
  return (
    <Card
      title="Main models"
      padding="none"
      action={source === "pinned" ? (
        <Button variant="ghost" size="xs" icon="restart_alt" onClick={onReset} loading={saving}>Reset to automatic</Button>
      ) : null}
    >
      <p className="border-b border-w-10 px-4 py-2 text-[12px] text-muted">
        {source === "pinned"
          ? "Your pinned list."
          : "Automatic list: newest model per family and recently used combos. Pin a model to keep your own list."}
      </p>
      {entries.length === 0 ? (
        <EmptyState icon="deployed_code" title="No main models yet" description="Connect a provider account or pin a model from the table below." />
      ) : (
        <div className="overflow-hidden">
          <ul className="-mb-px -mr-px grid min-w-0 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
            {entries.map((entry) => (
              <ModelTile key={entry.id} entry={entry} onTogglePin={onTogglePin} saving={saving} />
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
