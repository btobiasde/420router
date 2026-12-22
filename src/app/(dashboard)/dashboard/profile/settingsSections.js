import { Skeleton } from "@/shared/components/ui";

export function SectionLabel({ children }) {
  return (
    <div className="col-span-full pt-2 first:pt-0">
      <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">{`// ${children}`}</p>
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-6 lg:flex-row lg:gap-10" role="status" aria-busy="true" aria-label="Loading settings">
      <Skeleton className="h-8 w-full shrink-0 lg:h-56 lg:w-48" />
      <div className="grid min-w-0 flex-1 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {[0, 1].map((card) => (
          <div key={card} className="flex flex-col gap-3 border border-w-10 bg-surface p-4">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-8 w-28" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function RoleIdEditor({ ids, draft, onDraft, onAdd, onRemove, disabled = false, placeholder = "123456789012345678" }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            onAdd();
          }}
          placeholder={placeholder}
          disabled={disabled}
          className="h-8 min-w-0 flex-1 border border-w-10 bg-well px-2.5 font-mono text-[13px] text-foreground placeholder:text-faint transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 focus:border-w-40 focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50"
        />
        <button
          type="button"
          onClick={onAdd}
          disabled={disabled}
          className="h-8 shrink-0 border border-w-10 bg-surface-2 px-3 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:text-foreground disabled:opacity-50"
        >
          Add
        </button>
      </div>
      {ids?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <span
              key={id}
              className="inline-flex h-6 items-center gap-1 border border-w-10 bg-surface-2 px-2 font-mono text-[12px] text-foreground"
            >
              {id}
              <button
                type="button"
                aria-label={`Remove ${id}`}
                onClick={() => onRemove(id)}
                disabled={disabled}
                className="material-symbols-outlined text-[14px] leading-none text-icon transition-colors duration-150 ease-terminal hover:text-foreground disabled:opacity-50"
              >
                close
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-faint">No roles pinged.</p>
      )}
    </div>
  );
}

export function DiscordIdChips({ ids, onRemove }) {
  if (!ids?.length) {
    return <p className="text-[12px] text-text-subtle">No admin Discord IDs configured.</p>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {ids.map((id) => (
        <span
          key={id}
          className="inline-flex h-6 items-center gap-1 border border-border bg-surface-2 px-2 font-mono text-[12px] text-text-main"
        >
          {id}
          <button
            type="button"
            aria-label={`Remove ${id}`}
            onClick={() => onRemove(id)}
            className="material-symbols-outlined text-[14px] leading-none text-text-muted hover:text-text-main"
          >
            close
          </button>
        </span>
      ))}
    </div>
  );
}
