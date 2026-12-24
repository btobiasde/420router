"use client";

import { useState } from "react";
import { Button, Card } from "@/shared/components/ui";
import { formatInt } from "@/shared/utils/format.js";

const MODEL_CODE = "truncate font-mono text-[12px] text-w-90";

function scopeLabel(item) {
  return item.scope === "alias" ? `Alias ${item.alias}` : `Combo ${item.comboName}`;
}

function SuggestionMeta({ item }) {
  if (item.kind === "gone") {
    const gone = item.gone || {};
    const hasStatus = typeof gone.status === "number";
    const message = typeof gone.message === "string" ? gone.message : "";
    return (
      <span className="text-[11px] text-warning" title={message || undefined}>
        {hasStatus ? `No longer served (HTTP ${gone.status})` : message || "Not available"}
      </span>
    );
  }
  if (item.kind === "upgrade" && item.releaseDate) {
    return <span className="text-[11px] text-muted">Released {item.releaseDate}</span>;
  }
  return null;
}

function ModelPair({ item }) {
  return (
    <>
      <code className={MODEL_CODE} title={item.model}>{item.model}</code>
      {item.suggested && (
        <>
          <span className="material-symbols-outlined shrink-0 text-[14px] text-faint" aria-hidden="true">chevron_right</span>
          <code className={MODEL_CODE} title={item.suggested}>{item.suggested}</code>
        </>
      )}
    </>
  );
}

export default function ModelUpdates({ items, busyKey, onApply, onIgnore }) {
  const [showIgnored, setShowIgnored] = useState(false);
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;
  const visible = list.filter((item) => !item.ignored);
  const ignored = list.filter((item) => item.ignored);
  const busy = (item) => busyKey === item.key;

  return (
    <Card title="Model updates" padding="md">
      <p className="text-[12px] text-muted">
        A newer model is available for these combos and aliases, or the provider no longer serves the model.
      </p>
      {visible.length > 0 && (
        <ul className="mt-3 flex flex-col">
          {visible.map((item) => (
            <li key={item.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-w-5 py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                  <span className="text-[12px] font-medium text-foreground">{scopeLabel(item)}</span>
                  <ModelPair item={item} />
                </div>
                <SuggestionMeta item={item} />
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {item.suggested && (
                  <Button size="sm" loading={busy(item)} disabled={busy(item)} onClick={() => onApply(item)}>
                    Update
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy(item)} onClick={() => onIgnore(item, true)}>
                  Ignore
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {ignored.length > 0 && (
        <div className={`flex flex-col gap-2 ${visible.length > 0 ? "mt-3 border-t border-w-5 pt-3" : "mt-3"}`}>
          <button
            type="button"
            onClick={() => setShowIgnored((open) => !open)}
            aria-expanded={showIgnored}
            className="self-start text-[11px] font-medium text-muted hover:text-foreground"
          >
            {formatInt(ignored.length)} ignored - show
          </button>
          {showIgnored && (
            <ul className="flex flex-col gap-2">
              {ignored.map((item) => (
                <li key={item.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                  <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-muted">
                    <span>{scopeLabel(item)}</span>
                    <ModelPair item={item} />
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onIgnore(item, false)}>
                    Show again
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
