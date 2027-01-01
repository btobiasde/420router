import { Skeleton } from "@/shared/components/ui";

export const ID_PATTERN = /^\d{17,20}$/;

export function SectionSkeleton() {
  return (
    <div className="grid min-w-0 flex-1 grid-cols-1 items-start gap-4" role="status" aria-busy="true" aria-label="Loading section">
      {[0, 1].map((card) => (
        <div key={card} className="flex flex-col gap-3 border border-w-5 bg-w-2/40 p-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-8 w-28" />
        </div>
      ))}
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
          aria-label="Discord role ID"
          disabled={disabled}
          className="h-8 min-w-0 flex-1 border border-w-10 bg-well px-2.5 font-mono text-[13px] text-foreground placeholder:text-faint transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 focus:border-w-40 focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50"
        />
        <button
          type="button"
          onClick={onAdd}
          disabled={disabled}
          className="h-8 shrink-0 border border-w-10 bg-surface-2 px-3 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50"
        >
          Add
        </button>
      </div>
      {ids?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <span
              key={id}
              className="inline-flex h-8 items-center gap-1 border border-w-10 bg-w-2 px-2 font-mono text-[12px] text-foreground"
            >
              {id}
              <button
                type="button"
                aria-label={`Remove ${id}`}
                onClick={() => onRemove(id)}
                disabled={disabled}
                className="material-symbols-outlined flex size-6 items-center justify-center text-[14px] leading-none text-icon transition-colors duration-150 ease-terminal hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 disabled:opacity-50"
              >
                close
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[12px] text-muted">No roles pinged.</p>
      )}
    </div>
  );
}

export function DiscordIdChips({ ids, onRemove }) {
  if (!ids?.length) {
    return <p className="text-[12px] text-muted">No admin Discord IDs configured.</p>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {ids.map((id) => (
        <span
          key={id}
          className="inline-flex h-8 items-center gap-1 border border-w-10 bg-w-2 px-2 font-mono text-[12px] text-foreground"
        >
          {id}
          <button
            type="button"
            aria-label={`Remove ${id}`}
            onClick={() => onRemove(id)}
            className="material-symbols-outlined flex size-6 items-center justify-center text-[14px] leading-none text-icon transition-colors duration-150 ease-terminal hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
          >
            close
          </button>
        </span>
      ))}
    </div>
  );
}
