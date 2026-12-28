"use client";

import { useState } from "react";
import { cn } from "@/shared/utils/cn";
import { STATE_DOT, accountState, accountsForModel, stepRule, stepState } from "@/shared/utils/comboStatus";
import Toggle from "./Toggle";

const FADE = "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal";
const FOCUS = "focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-w-70";

function IconButton({ icon, label, danger = false, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center text-muted disabled:cursor-not-allowed disabled:opacity-25",
        danger ? "hover:bg-danger-soft hover:text-danger" : "hover:bg-w-8 hover:text-foreground",
        FADE,
        FOCUS
      )}
      {...props}
    >
      <span className="material-symbols-outlined text-[14px] leading-none" aria-hidden="true">{icon}</span>
    </button>
  );
}

function AccountChip({ selected, dot, name, detail, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 border px-2 text-[11px]",
        selected ? "border-w-40 bg-w-10 text-foreground" : "border-w-10 text-muted hover:border-w-24 hover:text-foreground",
        FADE,
        FOCUS
      )}
    >
      {dot && <span className={cn("size-1.5 shrink-0", dot)} aria-hidden="true" />}
      <span className="truncate">{name}</span>
      {detail && <span className="shrink-0 font-mono text-[10px] text-muted">{detail}</span>}
    </button>
  );
}

export default function ComboStepItem({ index, step, status, isFirst, isLast, dragging, onChange, onMove, onDuplicate, onRemove, onDragStart, onDragEnter, onDragEnd }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(step.model);
  const [grabbed, setGrabbed] = useState(false);
  const accounts = accountsForModel(step.model, status);
  const chosen = step.accounts || [];
  const state = stepState(step, status);
  const rule = stepRule(step, status);
  const missing = status ? chosen.filter((id) => !accounts.some((account) => account.id === id)) : [];

  const commit = () => {
    const model = draft.trim();
    setEditing(false);
    if (!model || model === step.model) {
      setDraft(step.model);
      return;
    }
    const sameProvider = model.split("/")[0] === step.model.split("/")[0];
    onChange({ ...step, model, accounts: sameProvider ? step.accounts : undefined });
  };

  const toggleAccount = (id) => {
    const next = chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id];
    onChange({ ...step, accounts: next.length ? next : undefined });
  };

  return (
    <li
      draggable={grabbed}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(index));
        onDragStart(index);
      }}
      onDragEnter={() => onDragEnter(index)}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
      onDragEnd={() => {
        setGrabbed(false);
        onDragEnd();
      }}
      className={cn("flex min-w-0 flex-col gap-2 border border-w-8 bg-w-2 px-2.5 py-2", dragging && "border-w-40 opacity-60", FADE)}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className="hidden shrink-0 cursor-grab py-1 text-faint hover:text-foreground sm:block"
          onPointerDown={() => setGrabbed(true)}
          onPointerUp={() => setGrabbed(false)}
          title="Drag to reorder"
          aria-hidden="true"
        >
          <svg viewBox="0 0 8 14" className="h-3.5 w-2" fill="currentColor">
            {[1, 6, 11].flatMap((y) => [0, 5].map((x) => <rect key={`${x}-${y}`} x={x} y={y} width="2" height="2" />))}
          </svg>
        </span>
        <span className="w-4 shrink-0 text-center font-mono text-[11px] text-faint">{index + 1}</span>
        {state && <span className={cn("size-1.5 shrink-0", STATE_DOT[state.kind])} role="img" aria-label={state.label} title={state.label} />}
        {editing ? (
          <input
            autoFocus
            value={draft}
            aria-label={`Model of step ${index + 1}`}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
              if (event.key === "Escape") {
                event.stopPropagation();
                setDraft(step.model);
                setEditing(false);
              }
            }}
            className="h-6 min-w-0 flex-1 border border-w-24 bg-transparent px-1.5 font-mono text-[12px] text-foreground outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(step.model);
              setEditing(true);
            }}
            title={`${step.model} (click to edit)`}
            className={cn("h-6 min-w-0 flex-1 truncate px-1.5 text-left font-mono text-[12px] hover:bg-w-5", step.off ? "text-faint line-through" : "text-foreground", FADE, FOCUS)}
          >
            {step.model}
          </button>
        )}
        <div className="flex shrink-0 items-center">
          <IconButton icon="arrow_upward" label={`Move step ${index + 1} up`} disabled={isFirst} onClick={() => onMove(index, index - 1)} />
          <IconButton icon="arrow_downward" label={`Move step ${index + 1} down`} disabled={isLast} onClick={() => onMove(index, index + 1)} />
          <IconButton icon="content_copy" label={`Duplicate step ${index + 1}`} onClick={onDuplicate} />
          <IconButton icon="close" label={`Remove step ${index + 1}`} danger onClick={onRemove} />
        </div>
        <Toggle size="sm" checked={!step.off} onChange={(on) => onChange({ ...step, off: on ? undefined : true })} aria-label={`Use step ${index + 1}`} />
      </div>

      {(accounts.length > 0 || missing.length > 0) && (
        <div className={cn("flex max-h-24 min-w-0 flex-wrap items-center gap-1 overflow-y-auto pl-6 custom-scrollbar sm:pl-12", step.off && "opacity-50")} role="group" aria-label={`Accounts of step ${index + 1}`}>
          <AccountChip selected={!chosen.length} name="All accounts" onClick={() => onChange({ ...step, accounts: undefined })} />
          {accounts.map((account) => {
            const current = accountState(account, step.model);
            return (
              <AccountChip
                key={account.id}
                selected={chosen.includes(account.id)}
                dot={STATE_DOT[current.kind]}
                name={account.name}
                detail={current.label === "ready" ? "" : current.label}
                onClick={() => toggleAccount(account.id)}
              />
            );
          })}
          {missing.map((id) => (
            <AccountChip key={id} selected dot={STATE_DOT.missing} name="Deleted account" detail="click to remove" onClick={() => toggleAccount(id)} />
          ))}
        </div>
      )}

      {rule && !step.off && (
        <p className="flex min-w-0 items-start gap-1.5 pl-6 text-[11px] leading-4 text-warning sm:pl-12">
          <span className="material-symbols-outlined shrink-0 text-[14px] leading-4" aria-hidden="true">warning</span>
          <span className="min-w-0 break-words">A routing rule sends this to {rule}. Pick accounts to use this provider directly.</span>
        </p>
      )}
    </li>
  );
}
